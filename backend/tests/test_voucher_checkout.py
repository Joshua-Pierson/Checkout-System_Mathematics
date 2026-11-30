"""Run without MySQL: python backend/test_voucher_checkout.py.
SQLite exercises real commit/rollback behavior; it does not test MySQL row locks.
"""
import hashlib
import json
import sqlite3
import unittest
import uuid

from voucher_checkout import checkout_voucher, VoucherCheckoutError, money

CODE = 'TEST-VOUCHER-SECRET-123456'

class Cursor:
    def __init__(self, owner, dictionary):
        self.owner, self.dictionary = owner, dictionary
        self.cur = owner.db.cursor()
    def execute(self, sql, args=()):
        if self.owner.fail_on and self.owner.fail_on in sql:
            raise RuntimeError('Simulated database write failure')
        return self.cur.execute(sql.replace(' FOR UPDATE', '').replace('%s', '?'), args)
    def fetchone(self):
        row = self.cur.fetchone()
        return dict(row) if row is not None and self.dictionary else row
    def fetchall(self):
        return [dict(row) if self.dictionary else row for row in self.cur.fetchall()]
    @property
    def rowcount(self): return self.cur.rowcount
    @property
    def lastrowid(self): return self.cur.lastrowid
    def close(self): self.cur.close()

class Connection:
    def __init__(self, db): self.db, self.fail_on = db, None
    def cursor(self, dictionary=False, **_): return Cursor(self, dictionary)
    def start_transaction(self): self.db.execute('BEGIN')
    def commit(self): self.db.commit()
    def rollback(self): self.db.rollback()
    def close(self): pass

class VoucherTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:')
        self.db.row_factory = sqlite3.Row
        self.db.executescript('''
        CREATE TABLE financial_aid_vouchers(voucher_id INTEGER PRIMARY KEY,code_hash TEXT UNIQUE,student_id TEXT,student_name TEXT,balance NUMERIC,active BOOLEAN);
        CREATE TABLE voucher_payments(request_id TEXT PRIMARY KEY,request_hash TEXT,transaction_id TEXT UNIQUE,voucher_id INTEGER,sale_id INTEGER,amount NUMERIC,remaining_balance NUMERIC,response_json TEXT);
        CREATE TABLE inventory(item_id INTEGER PRIMARY KEY,name TEXT,unit_price NUMERIC,category TEXT,stock_quantity INTEGER,tax_rate NUMERIC);
        CREATE TABLE apparel_variants(variant_id INTEGER PRIMARY KEY,item_id INTEGER,size TEXT,color TEXT,stock_quantity INTEGER);
        CREATE TABLE multibuy_bundles(item_id INTEGER,trigger_quantity INTEGER,bundle_price NUMERIC);
        CREATE TABLE category_discounts(category TEXT,student_eligible BOOLEAN,employee_eligible BOOLEAN);
        CREATE TABLE discount_profiles(profile_name TEXT,discount_type TEXT,discount_value NUMERIC);
        CREATE TABLE sales(sale_id INTEGER PRIMARY KEY,payment_method TEXT,subtotal NUMERIC,tax NUMERIC,total NUMERIC,amount_paid NUMERIC,change_due NUMERIC,card_last4 TEXT);
        CREATE TABLE sale_items(sale_item_id INTEGER PRIMARY KEY,sale_id INTEGER,item_id INTEGER,name TEXT,unit_price NUMERIC,quantity INTEGER,tax_rate NUMERIC,line_total NUMERIC);
        ''')
        self.db.execute('INSERT INTO financial_aid_vouchers VALUES (1,?,?,?,?,1)', (hashlib.sha256(CODE.encode()).hexdigest(), '10001', 'Test Student', '100.00'))
        self.db.execute("INSERT INTO inventory VALUES (1007,'Sketchpad',10,'art supplies',10,0.1)")
        self.db.execute("INSERT INTO inventory VALUES (1008,'Pens',5,'stationery',10,0)")
        self.db.commit()
        self.conn = Connection(self.db)
        self.payload = {'request_id': str(uuid.uuid4()), 'voucher_code': CODE, 'student_id': '10001', 'cart': [{'item_id':1007,'quantity':2}], 'expected_total':22}
    def tearDown(self): self.db.close()
    def pay(self, **changes): return checkout_voucher(lambda: self.conn, {**self.payload, **changes})
    def scalar(self, sql): return self.db.execute(sql).fetchone()[0]
    def test_approved_payment_persists_balance_stock_sale_and_receipt(self):
        result = self.pay(total_due=0.01)
        self.assertEqual(result['total_due'],22)
        self.assertEqual(result['voucher_remaining'],78)
        self.assertEqual(self.scalar('SELECT balance FROM financial_aid_vouchers'),78)
        self.assertEqual(self.scalar('SELECT stock_quantity FROM inventory WHERE item_id=1007'),8)
        self.assertEqual(self.scalar('SELECT COUNT(*) FROM sales'),1)
        saved=json.loads(self.scalar('SELECT response_json FROM voucher_payments'))
        self.assertEqual(saved,result)
        self.assertIn('FINANCIAL AID VOUCHER',saved['receipt']['receipt_text'])
        self.assertNotIn(CODE,json.dumps(saved))
    def test_retry_returns_same_receipt_without_a_second_charge(self):
        first=self.pay()
        second=self.pay()
        self.assertEqual(first,second)
        self.assertEqual(self.scalar('SELECT balance FROM financial_aid_vouchers'),78)
        self.assertEqual(self.scalar('SELECT COUNT(*) FROM sales'),1)
    def test_reused_id_with_different_cart_is_rejected(self):
        self.pay()
        with self.assertRaises(VoucherCheckoutError) as caught:
            self.pay(cart=[{'item_id':1007,'quantity':1}],expected_total=11)
        self.assertEqual(caught.exception.status,409)
        self.assertEqual(self.scalar('SELECT balance FROM financial_aid_vouchers'),78)
    def test_insufficient_balance_declines_without_changes(self):
        self.db.execute('UPDATE financial_aid_vouchers SET balance=5');self.db.commit()
        with self.assertRaises(VoucherCheckoutError) as caught:self.pay()
        self.assertEqual(caught.exception.status,402)
        self.assertEqual(self.scalar('SELECT balance FROM financial_aid_vouchers'),5)
        self.assertEqual(self.scalar('SELECT stock_quantity FROM inventory WHERE item_id=1007'),10)
        self.assertEqual(self.scalar('SELECT COUNT(*) FROM sales'),0)
    def test_wrong_owner_bad_code_and_inactive_voucher_are_rejected(self):
        for changes in [{'student_id':'OTHER'},{'voucher_code':'NOT-A-VALID-VOUCHER-CODE'}]:
            with self.assertRaises(VoucherCheckoutError) as caught:self.pay(**changes)
            self.assertEqual(caught.exception.status,403)
        self.db.execute('UPDATE financial_aid_vouchers SET active=0');self.db.commit()
        with self.assertRaises(VoucherCheckoutError):self.pay()
        self.assertEqual(self.scalar('SELECT balance FROM financial_aid_vouchers'),100)
    def test_duplicate_item_lines_cannot_bypass_stock_checks(self):
        with self.assertRaises(VoucherCheckoutError):
            self.pay(cart=[{'item_id':1007,'quantity':6},{'item_id':1007,'quantity':6}],expected_total=132)
        self.assertEqual(self.scalar('SELECT balance FROM financial_aid_vouchers'),100)
    def test_write_failure_rolls_back_debit_and_inventory(self):
        for fail_on in ['UPDATE inventory','INSERT INTO sale_items','INSERT INTO voucher_payments']:
            with self.subTest(fail_on=fail_on):
                self.conn.fail_on=fail_on
                with self.assertRaises(RuntimeError):self.pay()
                self.assertEqual(self.scalar('SELECT balance FROM financial_aid_vouchers'),100)
                self.assertEqual(self.scalar('SELECT stock_quantity FROM inventory WHERE item_id=1007'),10)
                self.assertEqual(self.scalar('SELECT COUNT(*) FROM sales'),0)
    def test_total_change_requires_confirmation(self):
        with self.assertRaises(VoucherCheckoutError) as caught:self.pay(expected_total=1)
        self.assertEqual(caught.exception.code,'PRICE_CHANGED')
        self.assertEqual(self.scalar('SELECT balance FROM financial_aid_vouchers'),100)
    def test_discount_and_multibuy_use_server_rules(self):
        self.db.execute("INSERT INTO multibuy_bundles VALUES(1007,2,16)")
        self.db.execute("INSERT INTO category_discounts VALUES('art supplies',1,1)")
        self.db.execute("INSERT INTO discount_profiles VALUES('student','percent',15)")
        self.db.commit()
        result=self.pay(expected_total=14.96)
        self.assertEqual(result['subtotal'],16)
        self.assertEqual(result['discount'],2.4)
        self.assertEqual(result['total_due'],14.96)
    def test_variant_payment_decrements_both_stock_counts(self):
        self.db.execute("INSERT INTO apparel_variants VALUES(1,1007,'M','Blue',2)");self.db.commit()
        self.pay(cart=[{'item_id':1007,'variant_id':1,'quantity':2}])
        self.assertEqual(self.scalar('SELECT stock_quantity FROM apparel_variants'),0)
        self.assertEqual(self.scalar('SELECT stock_quantity FROM inventory WHERE item_id=1007'),8)
    def test_invalid_and_sold_out_variants_do_not_charge(self):
        self.db.execute("INSERT INTO apparel_variants VALUES(1,1007,'M','Blue',1)");self.db.commit()
        for variant_id in [1,999]:
            with self.assertRaises(VoucherCheckoutError):self.pay(cart=[{'item_id':1007,'variant_id':variant_id,'quantity':2}])
        self.assertEqual(self.scalar('SELECT balance FROM financial_aid_vouchers'),100)
    def test_flask_route_returns_receipt_and_reports_declines(self):
        try:
            import main
        except ImportError:
            self.skipTest('Flask integration dependencies are not installed')
        original = main.get_db_connection
        main.get_db_connection = lambda: self.conn
        try:
            client = main.app.test_client()
            response = client.post('/api/checkout/voucher', json=self.payload)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.get_json()['voucher_remaining'], 78)
            replay = client.post('/api/checkout/voucher', json=self.payload)
            self.assertEqual(replay.get_json(), response.get_json())
            self.assertEqual(self.scalar('SELECT COUNT(*) FROM sales'), 1)
            invalid = client.post('/api/checkout/voucher', json={})
            self.assertEqual(invalid.status_code, 400)
            self.assertEqual(invalid.get_json()['status'], 'error')
        finally:
            main.get_db_connection = original
    def test_invalid_quantities_empty_cart_and_nonfinite_amounts(self):
        for cart in [[],[{'item_id':1007,'quantity':-1}],[{'item_id':1007,'quantity':True}],[{'item_id':1007,'quantity':1.5}]]:
            with self.assertRaises(VoucherCheckoutError):self.pay(cart=cart)
        for value in ['NaN','Infinity',-1]:
            with self.assertRaises(VoucherCheckoutError):money(value)

if __name__=='__main__':unittest.main(verbosity=2)
