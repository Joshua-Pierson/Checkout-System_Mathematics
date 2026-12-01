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


MAX_STOCK = 2_147_483_647
_UNCONDITIONAL = object()


class StockConflict(ValueError):
    pass


def set_stock(item_id, size, color, stock, *, expected_stock=_UNCONDITIONAL, connect=None):
    """Set a variant's count and recalculate the product total in one transaction."""
    size = size.strip() if isinstance(size, str) else ''
    color = color.strip() if isinstance(color, str) else ''
    if not 1 <= len(size) <= 10 or not 1 <= len(color) <= 30:
        raise ValueError('Enter a size (1–10 characters), color (1–30 characters), and nonnegative stock.')
    if type(stock) is not int or not 0 <= stock <= MAX_STOCK:
        raise ValueError(f'Enter a whole-number quantity between 0 and {MAX_STOCK:,}.')
    conn = (connect or InventoryModel().get_connection)()
    cursor = None
    try:
        cursor = conn.cursor(dictionary=True)
        conn.start_transaction()
        cursor.execute('SELECT category FROM inventory WHERE item_id = %s FOR UPDATE', (item_id,))
        item = cursor.fetchone()
        if not item or item['category'].strip().lower() != 'apparel':
            raise ValueError('Choose an existing apparel item.')
        cursor.execute('''SELECT variant_id, stock_quantity FROM apparel_variants
                          WHERE item_id = %s AND size = %s AND color = %s FOR UPDATE''',
                       (item_id, size, color))
        existing = cursor.fetchone()
        if expected_stock is None and existing is not None:
            raise StockConflict('That size and color already exist. Select the existing variant to update it.')
        if expected_stock is not _UNCONDITIONAL and expected_stock is not None and (
            existing is None or existing['stock_quantity'] != expected_stock
        ):
            raise StockConflict('Stock changed since you opened this item. Review the refreshed quantity and try again.')
        if existing is None:
            cursor.execute('''INSERT INTO apparel_variants (item_id, size, color, stock_quantity)
                              VALUES (%s, %s, %s, %s)''', (item_id, size, color, stock))
        else:
            cursor.execute('UPDATE apparel_variants SET stock_quantity = %s WHERE variant_id = %s',
                           (stock, existing['variant_id']))
        cursor.execute('SELECT COALESCE(SUM(stock_quantity), 0) AS total FROM apparel_variants WHERE item_id = %s', (item_id,))
        total = int(cursor.fetchone()['total'])
        if total > MAX_STOCK:
            raise ValueError(f'Total item stock cannot exceed {MAX_STOCK:,}.')
        cursor.execute('UPDATE inventory SET stock_quantity = %s WHERE item_id = %s', (total, item_id))
        conn.commit()
        return total
    except Exception:
        conn.rollback()
        raise
    finally:
        if cursor is not None:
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
        total = set_stock(args.item_id, args.size, args.color, args.stock)
        print(f'{args.item_id}: {args.size.strip()} / {args.color.strip()} now has {args.stock}. Product total: {total}.')
