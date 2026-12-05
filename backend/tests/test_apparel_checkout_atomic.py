"""Real SQLite rollback coverage for the Flask apparel routes (no MySQL needed)."""
import sqlite3
import pytest
import main
import receipt_service
from test_voucher_checkout import Connection

class ShopConnection(Connection):
    def is_connected(self):
        return True

@pytest.fixture()
def shop(monkeypatch, tmp_path):
    db = sqlite3.connect(':memory:')
    db.row_factory = sqlite3.Row
    db.executescript('''
        CREATE TABLE inventory(item_id INTEGER PRIMARY KEY,name TEXT,unit_price NUMERIC,category TEXT,stock_quantity INTEGER,tax_rate NUMERIC);
        CREATE TABLE apparel_variants(variant_id INTEGER PRIMARY KEY,item_id INTEGER,size TEXT,color TEXT,stock_quantity INTEGER);
        CREATE TABLE sales(sale_id INTEGER PRIMARY KEY,payment_method TEXT,subtotal NUMERIC,tax NUMERIC,total NUMERIC,amount_paid NUMERIC,change_due NUMERIC,card_last4 TEXT,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
        CREATE TABLE sale_items(sale_item_id INTEGER PRIMARY KEY,sale_id INTEGER,item_id INTEGER,name TEXT,unit_price NUMERIC,quantity INTEGER,tax_rate NUMERIC,line_total NUMERIC);
        CREATE TABLE cash_drawer(drawer_id INTEGER PRIMARY KEY,balance_cents INTEGER,threshold_cents INTEGER,version INTEGER);
        INSERT INTO cash_drawer VALUES(1,NULL,2500,0);
        INSERT INTO inventory VALUES(2001,'University Long Sleeve Hoodie',45,'apparel',6,0);
        INSERT INTO apparel_variants VALUES(1,2001,'M','Navy',5),(2,2001,'L','Navy',1);
    ''')
    conn=ShopConnection(db)
    monkeypatch.setattr(main,'get_db_connection',lambda:conn)
    monkeypatch.setattr(main.discount_dao_manager,'get_multibuy_rules',lambda:{})
    monkeypatch.setattr(main.discount_dao_manager,'get_eligibility_map',lambda:{})
    monkeypatch.setattr(main.discount_dao_manager,'get_discount_rules',lambda:{})
    monkeypatch.setattr(receipt_service,'RECEIPTS_DIR',str(tmp_path))
    yield main.app.test_client(), db, conn
    db.close()

def stocks(db):
    return [row[0] for row in db.execute('SELECT stock_quantity FROM apparel_variants ORDER BY variant_id')]

def test_drawer_warning_staff_settings_and_cash_checkout(shop, monkeypatch):
    client, _, conn = shop
    monkeypatch.setattr(main.auth_manager, 'verify_staff_credentials', lambda staff_id, pin: (
        (True, {'role': staff_id}) if pin == '6789' else (False, None)
    ))
    path = '/api/staff/cash-drawer'
    staff = {'staff_id': 'cashier', 'pin': '6789'}
    manager = {**staff, 'staff_id': 'manager'}

    def status():
        response = client.post(path, json=staff)
        assert response.status_code == 200
        return response.get_json()['data']

    def save(credentials=staff, **values):
        return client.put(path, json={**credentials, 'threshold': '25.00', **values})

    assert client.post(path, json={}).status_code == 401
    assert client.put(path, json={}).status_code == 401
    assert save({**staff, 'pin': 'invalid'}, expected_version=0).status_code == 401
    assert save({**staff, 'staff_id': 'student'}, expected_version=0).status_code == 403
    assert status() == {'balance_cents': None, 'threshold_cents': 2500, 'version': 0, 'low_change': False}
    assert save(expected_version=0, threshold='25.001').status_code == 400
    assert save(manager, expected_version=0, counted_cash='25.00').status_code == 200
    assert status()['low_change'] is False
    assert save(expected_version=1, counted_cash='12.50').status_code == 200
    assert status()['low_change'] is True
    cash_sale = {'cart': [{'item_id': 2001, 'variant_id': 1, 'quantity': 1}], 'cash_tendered': 50}
    conn.fail_on = 'UPDATE cash_drawer'
    assert client.post('/api/checkout/cash', json=cash_sale).status_code == 500
    assert status()['balance_cents'] == 1250
    assert stocks(conn.db) == [5, 1]
    conn.fail_on = None
    assert client.post('/api/checkout/cash', json=cash_sale).status_code == 200
    assert status()['balance_cents'] == 5750
    assert status()['low_change'] is False
    assert save(expected_version=2, counted_cash='25.00').status_code == 409
    assert save({**staff, 'staff_id': 'staff'}, expected_version=3, threshold='60.00').status_code == 200
    assert status()['balance_cents'] == 5750
    assert status()['low_change'] is True

@pytest.mark.parametrize('method',['cash','card'])
def test_sale_tracks_medium_and_large_independently(shop,method):
    client,db,_=shop
    payload={'cart':[{'item_id':2001,'variant_id':1,'quantity':2},{'item_id':2001,'variant_id':2,'quantity':1}], 'cash_tendered':200,'card_number':'4242424242424242'}
    response=client.post('/api/checkout/'+method,json=payload)
    assert response.status_code==200,response.get_json()
    assert stocks(db)==[3,0]
    assert db.execute('SELECT stock_quantity FROM inventory').fetchone()[0]==3
    sale = db.execute('SELECT payment_method, total, change_due FROM sales').fetchone()
    assert tuple(sale) == (method, 135, 65 if method == 'cash' else 0)
    assert db.execute('SELECT SUM(quantity) FROM sale_items').fetchone()[0] == 3
    receipt=response.get_json()['receipt']['receipt_text']
    assert 'Size: M | Color: Navy' in receipt and 'Size: L | Color: Navy' in receipt

@pytest.mark.parametrize('method',['cash','card'])
def test_duplicate_lines_cannot_oversell_a_size(shop,method):
    client,db,_=shop
    response=client.post('/api/checkout/'+method,json={'cart':[{'item_id':2001,'variant_id':2,'quantity':1}]*2,'cash_tendered':200,'card_number':'4242424242424242'})
    assert response.status_code==409
    assert stocks(db)==[5,1]

@pytest.mark.parametrize('method',['cash','card'])
def test_variant_write_failure_rolls_back_parent_stock(shop,method):
    client,db,conn=shop
    conn.fail_on='UPDATE apparel_variants'
    response=client.post('/api/checkout/'+method,json={'cart':[{'item_id':2001,'variant_id':1,'quantity':2}],'cash_tendered':200,'card_number':'4242424242424242'})
    assert response.status_code==500
    assert stocks(db)==[5,1]
    assert db.execute('SELECT stock_quantity FROM inventory').fetchone()[0]==6

def test_unselected_variant_is_rejected_and_totals_keep_variants(shop):
    client,db,_=shop
    assert client.post('/api/checkout/cash',json={'cart':[{'item_id':2001,'quantity':1}],'cash_tendered':200}).status_code==400
    response=client.post('/api/cart/calculate',json={'items':[{'item_id':2001,'variant_id':1,'quantity':1},{'item_id':2001,'variant_id':2,'quantity':1}]})
    assert response.status_code==200,response.get_json()
    assert [item['variant_id'] for item in response.get_json()['items']]==[1,2]
    assert response.get_json()['total']==90
    assert stocks(db)==[5,1]

def test_inventory_exposes_real_variant_quantities(shop):
    client,_,_=shop
    response=client.get('/api/inventory')
    assert response.status_code==200,response.get_json()
    assert [(row['size'],row['stock_quantity']) for row in response.get_json()['data'][0]['variants']]==[('L',1),('M',5)]


def save_stock(client, **changes):
    payload = {
        'staff_id': 'manager-test', 'pin': '6789', 'size': 'M', 'color': 'Navy',
        'stock_quantity': 0, 'expected_stock': 5,
    }
    return client.put('/api/manager/items/2001/variant-stock', json={**payload, **changes})


def test_manager_can_set_zero_and_add_variant(shop, monkeypatch):
    client, db, _ = shop
    monkeypatch.setattr(main.auth_manager, 'verify_staff_credentials',
                        lambda *_: (True, {'role': 'manager'}))
    response = save_stock(client)
    assert response.status_code == 200
    assert response.get_json()['stock_quantity'] == 1
    assert stocks(db) == [0, 1]

    response = save_stock(client, size='S', color='Black', stock_quantity=7, expected_stock=None)
    assert response.status_code == 200
    assert response.get_json()['stock_quantity'] == 8
    assert stocks(db) == [0, 1, 7]
    assert db.execute('SELECT stock_quantity FROM inventory').fetchone()[0] == 8


def test_manager_stock_rejects_stale_invalid_and_unauthorized_updates(shop, monkeypatch):
    client, db, _ = shop
    monkeypatch.setattr(main.auth_manager, 'verify_staff_credentials',
                        lambda *_: (True, {'role': 'cashier'}))
    assert save_stock(client).status_code == 403

    monkeypatch.setattr(main.auth_manager, 'verify_staff_credentials',
                        lambda *_: (True, {'role': 'admin'}))
    assert save_stock(client, expected_stock=4).status_code == 409
    assert save_stock(client, expected_stock=None).status_code == 409
    assert save_stock(client, stock_quantity=1.5).status_code == 400
    assert stocks(db) == [5, 1]


def test_manager_stock_rolls_back_when_total_cannot_be_saved(shop, monkeypatch):
    client, db, conn = shop
    monkeypatch.setattr(main.auth_manager, 'verify_staff_credentials',
                        lambda *_: (True, {'role': 'manager'}))
    conn.fail_on = 'UPDATE inventory'
    assert save_stock(client).status_code == 500
    assert stocks(db) == [5, 1]
    assert db.execute('SELECT stock_quantity FROM inventory').fetchone()[0] == 6

@pytest.mark.parametrize('payload', [
    {'cart':[{'item_id':2001,'variant_id':1,'quantity':2}],'cash_tendered':1},
    {'cart':[{'item_id':2001,'variant_id':1,'quantity':-2}],'cash_tendered':200},
    {'cart':[{'item_id':2001,'variant_id':999,'quantity':1}],'cash_tendered':200},
])
def test_invalid_selection_or_short_payment_changes_neither_stock(shop,payload):
    client,db,_=shop
    response=client.post('/api/checkout/cash',json=payload)
    assert response.status_code in (400,404)
    assert stocks(db)==[5,1]
    assert db.execute('SELECT stock_quantity FROM inventory').fetchone()[0]==6
    assert db.execute('SELECT COUNT(*) FROM sales').fetchone()[0] == 0


@pytest.mark.parametrize('method', ['cash', 'card'])
def test_sale_line_write_failure_rolls_back_stock_and_sale(shop, method):
    client, db, conn = shop
    conn.fail_on = 'INSERT INTO sale_items'
    response = client.post('/api/checkout/' + method, json={
        'cart': [{'item_id': 2001, 'variant_id': 1, 'quantity': 2}],
        'cash_tendered': 200, 'card_number': '4242424242424242',
    })
    assert response.status_code == 500
    assert stocks(db) == [5, 1]
    assert db.execute('SELECT stock_quantity FROM inventory').fetchone()[0] == 6
    assert db.execute('SELECT COUNT(*) FROM sales').fetchone()[0] == 0


def test_manager_report_counts_each_sale_once_and_uses_central_day(shop, monkeypatch):
    client, db, conn = shop
    monkeypatch.setattr(main.auth_manager, 'verify_staff_credentials', lambda staff_id, pin: (
        (True, {'role': staff_id}) if pin == '6789' else (False, None)
    ))
    db.executescript("""
        INSERT INTO sales(sale_id, payment_method, total, created_at) VALUES
            (1, 'cash', 90, '2026-03-08 06:00:00'),
            (2, 'voucher', 51.90, '2026-03-09 04:59:59'),
            (3, 'card', 45, '2026-03-09 05:00:00'),
            (4, 'card', 45, '2026-03-08 05:59:59');
        INSERT INTO sale_items(sale_id, item_id, quantity, line_total) VALUES
            (1, 2001, 1, 45), (1, 2001, 1, 45), (2, 2001, 1, 45), (2, 9999, 2, 10),
            (3, 2001, 1, 45), (4, 2001, 1, 45);
    """)

    path = '/api/manager/reports/daily-sales'
    payload = {'date': '2026-03-08', 'staff_id': 'manager', 'pin': '6789'}
    assert client.post(path, json={}).status_code == 401
    assert client.post(path, json={**payload, 'pin': 'bad'}).status_code == 401
    assert client.post(path, json={**payload, 'staff_id': 'cashier'}).status_code == 403
    assert client.post(path, json={**payload, 'date': '2026-02-30'}).status_code == 400
    response = client.post(path, json=payload)
    assert response.status_code == 200, response.get_json()
    assert response.headers['Cache-Control'] == 'no-store'
    result = response.get_json()['data']
    assert result['sale_count'] == 2
    assert result['total_collected'] == 141.90
    assert {row['category']: (row['units_sold'], row['merchandise_subtotal'])
            for row in result['categories']} == {'apparel': (3, 135), 'Uncategorized': (2, 10)}
    assert conn.time_zone == '+00:00'

    empty = client.post(path, json={**payload, 'date': '2026-03-10', 'staff_id': 'admin'})
    assert empty.status_code == 200
    result = empty.get_json()['data']
    assert (result['sale_count'], result['total_collected'], result['categories']) == (0, 0, [])
