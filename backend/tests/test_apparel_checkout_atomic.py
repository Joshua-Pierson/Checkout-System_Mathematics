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

@pytest.mark.parametrize('method',['cash','card'])
def test_sale_tracks_medium_and_large_independently(shop,method):
    client,db,_=shop
    payload={'cart':[{'item_id':2001,'variant_id':1,'quantity':2},{'item_id':2001,'variant_id':2,'quantity':1}], 'cash_tendered':200,'card_number':'4242424242424242'}
    response=client.post('/api/checkout/'+method,json=payload)
    assert response.status_code==200,response.get_json()
    assert stocks(db)==[3,0]
    assert db.execute('SELECT stock_quantity FROM inventory').fetchone()[0]==3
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
