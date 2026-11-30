"""Local issuer tools. Never create vouchers from client-supplied balances."""
import argparse
import hashlib
import secrets
from decimal import Decimal
from pathlib import Path

from mysql_dao import InventoryModel
from voucher_checkout import money


def setup():
    conn = InventoryModel().get_connection()
    cursor = conn.cursor()
    try:
        for statement in Path(__file__).with_name("voucher_schema.sql").read_text().split(";"):
            if statement.strip():
                cursor.execute(statement)
        conn.commit()
        print("Voucher tables are ready. Existing records were preserved.")
    finally:
        cursor.close()
        conn.close()


def create():
    student_id = input("Student ID: ").strip()
    name = input("Student name: ").strip()
    amount = money(input("Initial voucher balance ($): ").strip())
    if not student_id or len(student_id) > 50 or not name or len(name) > 100:
        raise ValueError("Enter a student ID (up to 50 characters) and name (up to 100).")
    if not Decimal("0.00") < amount <= Decimal("99999999.99"):
        raise ValueError("Initial balance must be between $0.01 and $99,999,999.99.")
    code = secrets.token_urlsafe(24)
    conn = InventoryModel().get_connection()
    cursor = conn.cursor()
    try:
        cursor.execute("INSERT INTO financial_aid_vouchers (code_hash, student_id, student_name, balance) VALUES (%s,%s,%s,%s)",
                       (hashlib.sha256(code.encode()).hexdigest(), student_id, name, str(amount)))
        conn.commit()
        print(f"Voucher created for {name} ({student_id}), balance ${amount:.2f}.")
        print(f"Voucher code (give this to the student): {code}")
        print("Keep this code. Only its hash is stored in the database.")
    finally:
        cursor.close()
        conn.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Set up vouchers or issue a new voucher locally.")
    parser.add_argument("action", choices=["setup", "create"])
    action = parser.parse_args().action
    if action == "setup":
        setup()
    else:
        create()
