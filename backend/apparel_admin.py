"""Local setup/restocking for apparel variants; never invents sizes or quantities."""
import argparse
from pathlib import Path
from mysql_dao import InventoryModel


def setup():
    schema = Path(__file__).with_name('init.sql').read_text()
    start = schema.index('CREATE TABLE IF NOT EXISTS apparel_variants')
    statement = schema[start:schema.index(';', start)]
    conn = InventoryModel().get_connection()
    cursor = conn.cursor()
    try:
        cursor.execute(statement)
        conn.commit()
        print('Apparel variant table is ready. Existing records were preserved.')
    finally:
        cursor.close()
        conn.close()


def set_stock(item_id, size, color, stock):
    size, color = size.strip(), color.strip()
    if not size or len(size) > 10 or not color or len(color) > 30 or stock < 0:
        raise ValueError('Enter a size (1–10 characters), color (1–30 characters), and nonnegative stock.')
    conn = InventoryModel().get_connection()
    cursor = conn.cursor(dictionary=True)
    try:
        conn.start_transaction()
        cursor.execute('SELECT category FROM inventory WHERE item_id = %s FOR UPDATE', (item_id,))
        item = cursor.fetchone()
        if not item or item['category'].strip().lower() != 'apparel':
            raise ValueError('Choose an existing apparel item.')
        cursor.execute('''INSERT INTO apparel_variants (item_id, size, color, stock_quantity)
                          VALUES (%s,%s,%s,%s)
                          ON DUPLICATE KEY UPDATE stock_quantity = VALUES(stock_quantity)''', (item_id, size, color, stock))
        cursor.execute('SELECT COALESCE(SUM(stock_quantity), 0) AS total FROM apparel_variants WHERE item_id = %s', (item_id,))
        total = int(cursor.fetchone()['total'])
        cursor.execute('UPDATE inventory SET stock_quantity = %s WHERE item_id = %s', (total, item_id))
        conn.commit()
        print(f'{item_id}: {size} / {color} now has {stock}. Product total: {total}.')
    except Exception:
        conn.rollback()
        raise
    finally:
        cursor.close()
        conn.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Configure size/color stock. set-stock replaces that combination\'s quantity.')
    commands = parser.add_subparsers(dest='action', required=True)
    commands.add_parser('setup')
    command = commands.add_parser('set-stock')
    command.add_argument('--item-id', type=int, required=True)
    command.add_argument('--size', required=True)
    command.add_argument('--color', required=True)
    command.add_argument('--stock', type=int, required=True)
    args = parser.parse_args()
    if args.action == 'setup':
        setup()
    else:
        set_stock(args.item_id, args.size, args.color, args.stock)
