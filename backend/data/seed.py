import csv
import time
import os
import mysql.connector
from mysql.connector import Error


def get_db_connection():
    """Loops until the MySQL daemon is ready to accept connections."""
    for attempt in range(15):
        try:
            conn = mysql.connector.connect(
                host=os.environ.get("DB_HOST", "db"),
                user=os.environ.get("DB_USER", "root"),
                password=os.environ.get("DB_PASSWORD", "rootpassword"),
                database=os.environ.get("DB_NAME", "pos_inventory"),
            )
            if conn.is_connected():
                return conn
        except Error:
            time.sleep(2)
    raise Exception("Database connection timeout. MySQL failed to initialize.")


def seed_database():
    conn = get_db_connection()
    cursor = conn.cursor()

    cursor.execute("SHOW COLUMNS FROM inventory LIKE 'sale_discount_type'")
    if cursor.fetchone() is None:
        cursor.execute("ALTER TABLE inventory ADD COLUMN sale_discount_type ENUM('percent', 'dollar') NULL")
    cursor.execute("SHOW COLUMNS FROM inventory LIKE 'sale_discount_value'")
    if cursor.fetchone() is None:
        cursor.execute("ALTER TABLE inventory ADD COLUMN sale_discount_value DECIMAL(10, 2) NULL")
    conn.commit()

    # Verify if data already exists to prevent duplicate ingestion on container restarts
    cursor.execute("SELECT COUNT(*) FROM inventory")
    if cursor.fetchone()[0] == 0:
        # items.csv sits next to this file (backend/data/items.csv)
        csv_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "items.csv")
        if not os.path.exists(csv_path):
            print(f"Seed skipped: {csv_path} not found.")
        else:
            with open(csv_path, mode="r", newline="") as file:
                csv_reader = csv.DictReader(file)
                for row in csv_reader:
                    cursor.execute(
                        """INSERT INTO inventory 
                        (item_id, name, unit_price, category, stock_quantity, tax_rate)
                        VALUES (%s, %s, %s, %s, %s, %s)""",
                        (
                            row["item_id"],
                            row["name"],
                            row["unit_price"],
                            row["category"],
                            row["stock_quantity"],
                            row["tax_rate"],
                        ),
                    )
            conn.commit()
            print("Database successfully seeded from CSV.")

    # Demo course and multi-buy data are inserted after inventory exists.
    cursor.executemany(
        """INSERT IGNORE INTO multibuy_bundles
        (item_id, trigger_quantity, bundle_price) VALUES (%s, %s, %s)""",
        [(1003, 5, 12.00)],
    )
    cursor.executemany(
        """INSERT IGNORE INTO course_bundles (course_code, item_id, quantity)
        VALUES (%s, %s, %s)""",
        [
            ("CS101", 1001, 1),
            ("CS101", 1003, 2),
            ("MATH201", 1002, 1),
            ("MATH201", 1003, 5),
        ],
    )

    # Apparel sizes/colors (only once, and only after inventory exists)
    cursor.execute("SELECT COUNT(*) FROM apparel_variants")
    if cursor.fetchone()[0] == 0:
        variants_csv = os.path.join(os.path.dirname(os.path.abspath(__file__)), "apparel_variants.csv")
        if os.path.exists(variants_csv):
            with open(variants_csv, mode="r", newline="") as file:
                for row in csv.DictReader(file):
                    cursor.execute(
                        """INSERT INTO apparel_variants (item_id, size, color, stock_quantity)
                        VALUES (%s, %s, %s, %s)""",
                        (row["item_id"], row["size"], row["color"], row["stock_quantity"]),
                    )
            conn.commit()
            print("Apparel variants seeded.")

    conn.commit()

    cursor.close()
    conn.close()


if __name__ == "__main__":
    seed_database()
