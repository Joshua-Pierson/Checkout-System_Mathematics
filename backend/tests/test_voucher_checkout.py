"""Financial aid vouchers (Sprint 4): pay, split, and staff approval.

Uses the real test database for vouchers, staff, stock and approvals. The
discount lookups are stubbed out because the shared test setup only builds
init.sql, which does not include the discount tables.
"""
import os

import pytest
from werkzeug.security import generate_password_hash

import main
import receipt_service
from voucher_service import split_amount

BACKEND = os.path.join(os.path.dirname(__file__), "..")
STAFF_ID, STAFF_PIN = "STF-1042", "4321"


def _run_sql_file(cur, path):
    text = open(path).read()
    for stmt in text.split(";"):
        lines = [ln for ln in stmt.splitlines() if not ln.strip().startswith("--")]
        sql = "\n".join(lines).strip()
        if sql and not sql.upper().startswith(("CREATE DATABASE", "USE ")):
            cur.execute(sql)


@pytest.fixture()
def shop(inventory_dao, monkeypatch, tmp_path):
    """Voucher V-T1 with $100.00 and one staff member, STF-1042 / PIN 4321."""
    conn = inventory_dao.get_connection()
    cur = conn.cursor()
    for table in ["voucher_approvals", "financial_aid_vouchers", "staff"]:
        cur.execute(f"DROP TABLE IF EXISTS {table}")
    _run_sql_file(cur, os.path.join(BACKEND, "voucher_schema.sql"))
    cur.execute(
        "CREATE TABLE staff (staff_id VARCHAR(50) PRIMARY KEY, name VARCHAR(100) NOT NULL, "
        "pin_hash VARCHAR(255) NOT NULL, role VARCHAR(50) DEFAULT 'cashier')")
    cur.execute("INSERT INTO staff (staff_id, name, pin_hash) VALUES (%s, %s, %s)",
                (STAFF_ID, "Jordan Taylor", generate_password_hash(STAFF_PIN)))
    cur.execute("INSERT INTO financial_aid_vouchers (voucher_id, student_id, student_name, balance) "
                "VALUES ('V-T1', 'S-1', 'Alex Morgan', 100.00)")
    conn.commit()
    cur.close()
    conn.close()

    monkeypatch.setattr(main.discount_dao_manager, "get_multibuy_rules", lambda: {})
    monkeypatch.setattr(main.discount_dao_manager, "get_eligibility_map", lambda: {})
    monkeypatch.setattr(main.discount_dao_manager, "get_discount_rules", lambda: {})
    monkeypatch.setattr(receipt_service, "RECEIPTS_DIR", str(tmp_path))
    return inventory_dao


def _one(dao, sql, args=()):
    conn = dao.get_connection()
    cur = conn.cursor()
    cur.execute(sql, args)
    row = cur.fetchone()
    cur.close()
    conn.close()
    return row


def _balance(dao):
    return float(_one(dao, "SELECT balance FROM financial_aid_vouchers WHERE voucher_id='V-T1'")[0])


def _approvals(dao):
    return _one(dao, "SELECT COUNT(*) FROM voucher_approvals")[0]


def _checkout(payload):
    body = {"voucher_id": "V-T1", "staff_id": STAFF_ID, "pin": STAFF_PIN}
    body.update(payload)
    return main.app.test_client().post("/api/checkout/voucher", json=body)


# Item 1001 is $85.00 with no tax. Item 1002 is $115.00 + 8.25% tax = $124.49.

# ---- Story 1: pay with a financial aid voucher ----

def test_voucher_pays_the_sale_and_balance_goes_down(shop):
    res = _checkout({"cart": [{"item_id": 1001, "quantity": 1}]})
    assert res.status_code == 200, res.get_json()
    body = res.get_json()
    assert body["voucher_used"] == 85.00
    assert body["voucher_balance_left"] == 15.00
    assert _balance(shop) == 15.00
    assert _one(shop, "SELECT stock_quantity FROM inventory WHERE item_id=1001")[0] == 39


def test_student_cannot_spend_more_than_the_voucher_holds(shop):
    res = _checkout({"cart": [{"item_id": 1002, "quantity": 1}]})
    assert res.status_code == 400
    assert res.get_json()["amount_due"] == 24.49
    assert _balance(shop) == 100.00                      # nothing taken
    assert _one(shop, "SELECT stock_quantity FROM inventory WHERE item_id=1002")[0] == 25
    assert _approvals(shop) == 0


def test_split_rule_uses_voucher_up_to_the_total():
    assert split_amount(100.00, 85.00) == (85.00, 0.00)
    assert split_amount(100.00, 124.49) == (100.00, 24.49)
    assert split_amount(0.00, 40.00) == (0.00, 40.00)


# ---- Story 2: split payment between a voucher and cash or card ----

def test_split_with_cash_collects_the_rest_and_gives_change(shop):
    res = _checkout({"cart": [{"item_id": 1002, "quantity": 1}],
                     "second_payment": {"method": "cash", "cash_tendered": 30.00}})
    assert res.status_code == 200, res.get_json()
    body = res.get_json()
    assert body["voucher_used"] == 100.00
    assert body["second_payment"]["second_amount"] == 24.49
    assert body["second_payment"]["change_due"] == 5.51
    assert _balance(shop) == 0.00


def test_split_with_card_collects_the_rest(shop):
    res = _checkout({"cart": [{"item_id": 1002, "quantity": 1}],
                     "second_payment": {"method": "card", "card_number": "4242424242424242"}})
    assert res.status_code == 200, res.get_json()
    second = res.get_json()["second_payment"]
    assert second["second_method"] == "card"
    assert second["second_amount"] == 24.49
    assert second["card_last4"] == "4242"
    assert _balance(shop) == 0.00


def test_declined_card_leaves_the_voucher_untouched(shop):
    res = _checkout({"cart": [{"item_id": 1002, "quantity": 1}],
                     "second_payment": {"method": "card", "card_number": "4000000000000002"}})
    assert res.status_code == 402
    assert _balance(shop) == 100.00
    assert _approvals(shop) == 0


# ---- Story 3: a staff member approves the voucher payment ----

def test_sale_does_not_finish_without_a_logged_in_staff_member(shop):
    res = main.app.test_client().post("/api/checkout/voucher", json={
        "voucher_id": "V-T1", "cart": [{"item_id": 1001, "quantity": 1}]})
    assert res.status_code == 403
    assert res.get_json()["status"] == "pending_staff_approval"
    assert _balance(shop) == 100.00
    assert _approvals(shop) == 0


def test_wrong_pin_does_not_approve(shop):
    res = _checkout({"pin": "0000", "cart": [{"item_id": 1001, "quantity": 1}]})
    assert res.status_code == 401
    assert _balance(shop) == 100.00
    assert _approvals(shop) == 0


def test_approval_is_saved_with_the_staff_id(shop):
    res = _checkout({"cart": [{"item_id": 1001, "quantity": 1}]})
    assert res.status_code == 200, res.get_json()
    body = res.get_json()
    assert body["approved_by"] == STAFF_ID
    row = _one(shop, "SELECT sale_id, voucher_id, staff_id, voucher_amount FROM voucher_approvals")
    assert row[0] == body["receipt"]["transaction_id"]
    assert (row[1], row[2], float(row[3])) == ("V-T1", STAFF_ID, 85.00)
