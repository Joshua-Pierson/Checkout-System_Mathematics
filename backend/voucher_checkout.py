"""Voucher charges use one database transaction; receipt replay makes retries safe.

Stories covered:
  * Pay with a financial aid voucher (balance goes down, never overspent).
  * Split payment: whatever the voucher does not cover is collected as a
    second payment (cash or card) on the same sale.
  * Staff approval: the sale does not finish until a logged-in staff member
    approves it, and the approval is saved with their ID.
"""
import hashlib
import json
import uuid
from collections import defaultdict
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

from discount_service import calculate_discounts, apply_multibuy, apply_item_discount
from apparel_variants import check_variant
from card_payment import authorize_card, CardDeclined
from sales_dao import insert_paid_sale
from cash_drawer import record_drawer_cash


class VoucherCheckoutError(Exception):
    def __init__(self, message, status=400, code="INVALID_VOUCHER_PAYMENT"):
        super().__init__(message)
        self.status = status
        self.code = code


def money(value):
    try:
        amount = Decimal(str(value))
        if not amount.is_finite() or amount < 0:
            raise ValueError()
        return amount.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    except (InvalidOperation, ValueError, TypeError):
        raise VoucherCheckoutError("Amounts must be finite, nonnegative numbers.")


def parse_request(data, *, approval_only=False):
    if not isinstance(data, dict):
        raise VoucherCheckoutError("Send a voucher code, student ID, and cart.")
    student_id = data.get("student_id")
    code = data.get("voucher_code")
    if not isinstance(student_id, str) or not student_id.strip() or len(student_id.strip()) > 50:
        raise VoucherCheckoutError("Enter the student ID assigned to the voucher.")
    if not isinstance(code, str) or not 12 <= len(code.strip()) <= 256:
        raise VoucherCheckoutError("Enter a valid voucher code.", 403)
    request_id = None
    if not approval_only:
        try:
            request_id = str(uuid.UUID(str(data.get("request_id", ""))))
        except ValueError:
            raise VoucherCheckoutError("A valid payment request ID is required.")
    cart = data.get("cart")
    if not isinstance(cart, list) or not cart or len(cart) > 200:
        raise VoucherCheckoutError("The cart must contain 1–200 lines.")
    merged = defaultdict(int)
    for line in cart:
        if not isinstance(line, dict):
            raise VoucherCheckoutError("Invalid cart line.")
        item_id, quantity = line.get("item_id"), line.get("quantity")
        variant_id = line.get("variant_id")
        if type(item_id) is not int or item_id < 1 or type(quantity) is not int or not 1 <= quantity <= 100000:
            raise VoucherCheckoutError("Item IDs and quantities must be positive whole numbers.")
        if variant_id is not None and (type(variant_id) is not int or variant_id < 1):
            raise VoucherCheckoutError("Invalid apparel variant ID.")
        merged[(item_id, variant_id)] += quantity
        if merged[(item_id, variant_id)] > 100000:
            raise VoucherCheckoutError("Requested quantity is too large.")
    lines = [{"item_id": key[0], "variant_id": key[1], "quantity": qty}
             for key, qty in sorted(merged.items(), key=lambda pair: (pair[0][0], pair[0][1] or 0))]
    employee_id = data.get("employee_id", "")
    if not isinstance(employee_id, str) or len(employee_id) > 50:
        raise VoucherCheckoutError("Invalid employee ID.")
    staff_id = data.get("staff_id", "")
    if not isinstance(staff_id, str) or len(staff_id.strip()) > 50:
        raise VoucherCheckoutError("Invalid staff ID.")
    second = data.get("second_payment") or {}
    if not isinstance(second, dict):
        raise VoucherCheckoutError("Invalid second payment.")
    method = second.get("method")
    if method not in (None, "cash", "card"):
        raise VoucherCheckoutError("The second payment must be cash or card.")
    cash_tendered = None
    card_number = None
    if method == "cash":
        if "cash_tendered" not in second:
            raise VoucherCheckoutError("Enter the cash tendered for the rest of the sale.")
        cash_tendered = money(second["cash_tendered"])
    if method == "card":
        card_number = second.get("card_number")
        if not isinstance(card_number, str) or not card_number.strip():
            raise VoucherCheckoutError("Enter a card number for the rest of the sale.")
    code_hash = hashlib.sha256(code.strip().encode()).hexdigest()
    # Only a fingerprint of the card goes into the request hash; the number is never stored.
    card_hash = hashlib.sha256(card_number.encode()).hexdigest() if card_number else None
    canonical = {"student_id": student_id.strip(), "employee_id": employee_id.strip(), "cart": lines, "code_hash": code_hash,
                 "staff_id": staff_id.strip(), "second_method": method,
                 "cash_tendered": str(cash_tendered) if cash_tendered is not None else None, "card_hash": card_hash}
    request_hash = hashlib.sha256(json.dumps(canonical, sort_keys=True).encode()).hexdigest()
    expected = money(data["expected_total"]) if "expected_total" in data else None
    second_payment = {"method": method, "cash_tendered": cash_tendered, "card_number": card_number}
    return canonical, request_id, request_hash, expected, second_payment


def receipt_text(items, subtotal, tax, total, discount_info, remaining, transaction_id, stamp,
                 voucher_charged=None, second_payment=None, approved_by=None):
    lines = ["CAMPUS CHECKOUT RECEIPT", f"Transaction ID: {transaction_id}", f"Date (UTC): {stamp}", "-" * 40]
    for item in items:
        lines.append(f"{item['name']} x{item['quantity']}  ${item['line_total']:.2f}")
        if item.get("bundle_applied"):
            lines.append(f"  Bundle: {item['bundle_trigger']} for ${item['bundle_price']:.2f}")
    lines += ["-" * 40, f"Subtotal: ${subtotal:.2f}"]
    if discount_info["amount"]:
        lines.append(f"{discount_info['type']} Discount: -${discount_info['amount']:.2f}")
    charged = total if voucher_charged is None else voucher_charged
    lines += [f"Tax: ${tax:.2f}", f"Total Due: ${total:.2f}", "Payment Method: FINANCIAL AID VOUCHER",
              f"Voucher charged: ${charged:.2f}"]
    if second_payment and second_payment["method"] == "cash":
        lines += [f"Cash paid: ${second_payment['amount']:.2f}",
                  f"Cash tendered: ${second_payment['cash_tendered']:.2f}",
                  f"Change due: ${second_payment['change_due']:.2f}"]
    elif second_payment and second_payment["method"] == "card":
        lines.append(f"Card ****{second_payment['card_last4']}: ${second_payment['amount']:.2f}")
    lines.append(f"Remaining voucher balance: ${remaining:.2f}")
    if approved_by:
        lines.append(f"Approved by staff ID: {approved_by}")
    return "\n".join(lines)


def checkout_voucher(connection_factory, data, verify_staff, *, approval_only=False):
    """verify_staff(staff_id, pin) -> (approved, profile); main.py passes AuthService's check."""
    payload, request_id, request_hash, expected, second = parse_request(data, approval_only=approval_only)
    approved_amount = money(data["expected_voucher_amount"]) if "expected_voucher_amount" in data else None
    # Staff approval: no logged-in staff member, no sale. Nothing is locked or charged yet.
    staff_id = payload["staff_id"]
    pin = data.get("pin")
    pin = str(pin).strip() if pin is not None else ""
    if not staff_id or not pin:
        raise VoucherCheckoutError("A staff member must log in with their ID and PIN to approve this voucher payment.", 403, "STAFF_APPROVAL_REQUIRED")
    approved, profile = verify_staff(staff_id, pin)
    if not approved:
        raise VoucherCheckoutError("Staff approval failed: invalid Staff ID or PIN.", 401, "STAFF_APPROVAL_REQUIRED")
    conn = connection_factory()
    cursor = None
    try:
        conn.start_transaction()
        cursor = conn.cursor(dictionary=True, buffered=True)
        # Lock the voucher first: simultaneous payments cannot spend the same balance.
        cursor.execute("SELECT voucher_id, student_id, student_name, balance, active FROM financial_aid_vouchers WHERE code_hash = %s FOR UPDATE", (payload["code_hash"],))
        voucher = cursor.fetchone()
        if not voucher or voucher["student_id"] != payload["student_id"]:
            raise VoucherCheckoutError("Voucher code or student ID is incorrect.", 403, "VOUCHER_NOT_FOUND")
        if not approval_only:
            cursor.execute("SELECT request_hash, voucher_id, response_json FROM voucher_payments WHERE request_id = %s FOR UPDATE", (request_id,))
            previous = cursor.fetchone()
            if previous:
                if previous["request_hash"] != request_hash or previous["voucher_id"] != voucher["voucher_id"]:
                    raise VoucherCheckoutError("This payment request ID was already used for another payment.", 409)
                result = json.loads(previous["response_json"])
                conn.rollback()
                return result
        if not voucher["active"]:
            raise VoucherCheckoutError("This financial aid voucher is inactive.", 403, "VOUCHER_INACTIVE")

        ids = sorted({line["item_id"] for line in payload["cart"]})
        placeholders = ", ".join(["%s"] * len(ids))
        sale_columns_missing = False
        try:
            cursor.execute(f"SELECT item_id, name, unit_price, category, stock_quantity, tax_rate, sale_discount_type, sale_discount_value FROM inventory WHERE item_id IN ({placeholders}) ORDER BY item_id FOR UPDATE", tuple(ids))
        except Exception:
            cursor.execute(f"SELECT item_id, name, unit_price, category, stock_quantity, tax_rate FROM inventory WHERE item_id IN ({placeholders}) ORDER BY item_id FOR UPDATE", tuple(ids))
            sale_columns_missing = True
        products = {row["item_id"]: row for row in cursor.fetchall()}
        quantities = defaultdict(int)
        for line in payload["cart"]:
            quantities[line["item_id"]] += line["quantity"]
        for item_id in ids:
            product = products.get(item_id)
            if not product:
                raise VoucherCheckoutError(f"Item {item_id} is no longer available.", 404)
            if quantities[item_id] > product["stock_quantity"]:
                raise VoucherCheckoutError(f"Insufficient stock for {product['name']}.", 409, "INSUFFICIENT_STOCK")
        # Keep all configuration reads on this same transaction/connection.
        cursor.execute("SELECT item_id, trigger_quantity, bundle_price FROM multibuy_bundles")
        deals = {row["item_id"]: {"trigger": int(row["trigger_quantity"]), "price": float(row["bundle_price"])} for row in cursor.fetchall()}
        cursor.execute("SELECT category, student_eligible, employee_eligible FROM category_discounts")
        eligibility = {row["category"]: {"student": bool(row["student_eligible"]), "employee": bool(row["employee_eligible"])} for row in cursor.fetchall()}
        cursor.execute("SELECT profile_name, discount_type, discount_value FROM discount_profiles")
        rules = {row["profile_name"]: {"type": row["discount_type"], "value": float(row["discount_value"])} for row in cursor.fetchall()}
        items = []
        for line in payload["cart"]:
            product = products[line["item_id"]]
            variant = None
            if line["variant_id"] is not None:
                cursor.execute("SELECT variant_id FROM apparel_variants WHERE variant_id = %s FOR UPDATE", (line["variant_id"],))
                cursor.fetchall()
            variant, error, status = check_variant(cursor, line["item_id"], line["variant_id"], line["quantity"])
            if error:
                raise VoucherCheckoutError(error, status, "INVALID_VARIANT")
            price = float(money(product["unit_price"]))
            rule = deals.get(line["item_id"])
            if rule and (rule["trigger"] < 2 or not 0 <= rule["price"] < rule["trigger"] * price):
                raise VoucherCheckoutError("Invalid multi-buy configuration. Ask a manager to review it.", 409)
            line_total, applied = apply_multibuy(price, line["quantity"], rule)
            if line.get("discount_type"):
                line_staff_id = line.get("staff_id") or staff_id
                line_pin = line.get("pin") or pin
                judgment_authorized, _ = verify_staff(line_staff_id, line_pin)
                if not judgment_authorized:
                    raise VoucherCheckoutError("Invalid staff credentials for the judgment discount.", 401)
            item_discount = apply_item_discount(line_total, line.get("discount_type") or (None if sale_columns_missing else product.get("sale_discount_type")), line.get("discount_value") if line.get("discount_value") is not None else (None if sale_columns_missing else product.get("sale_discount_value")))
            items.append({**line, "name": product["name"] + (f" ({variant['color']}, {variant['size']})" if variant else ""),
                          "category": product["category"], "price": price, "tax_rate": float(product["tax_rate"]),
                          "line_total": line_total, "bundle_applied": applied,
                          "bundle_trigger": rule["trigger"] if applied else None,
                          "bundle_price": rule["price"] if applied else None,
                          "item_discount": item_discount,
                          "discount": item_discount})
        for rule in rules.values():
            if rule["type"] not in ("percent", "dollar") or not 0 <= rule["value"] or (rule["type"] == "percent" and rule["value"] > 100):
                raise VoucherCheckoutError("Invalid discount configuration. Ask a manager to review it.", 409)
        discount_info = calculate_discounts(items, payload["student_id"], payload["employee_id"], eligibility, rules)
        subtotal = money(sum(item["line_total"] for item in items))
        discount = money(discount_info["amount"])
        tax = money(sum((item["line_total"] - item["discount"]) * item["tax_rate"] for item in items))
        # Match the existing cart/cash/card total calculation (round once at the end).
        total = money(round(sum(item["line_total"] for item in items) - discount_info["amount"] + sum((item["line_total"] - item["discount"]) * item["tax_rate"] for item in items), 2))
        if total <= 0:
            raise VoucherCheckoutError("Voucher payments must be greater than $0.00.")
        if expected is not None and total != expected:
            raise VoucherCheckoutError("The cart total changed. Review the refreshed total and try again.", 409, "PRICE_CHANGED")
        balance = money(voucher["balance"])
        # Split payment: the voucher covers what it can; the rest is a second payment.
        voucher_charged = min(balance, total)
        due = total - voucher_charged
        if not approval_only and approved_amount is not None and voucher_charged != approved_amount:
            raise VoucherCheckoutError("The amount covered by this voucher changed. Approve the voucher again to review the new amount.", 409, "VOUCHER_AMOUNT_CHANGED")
        if voucher_charged <= 0:
            raise VoucherCheckoutError("This voucher has $0.00 left. Use cash or card checkout instead.", 402, "INSUFFICIENT_VOUCHER_BALANCE")
        if approval_only:
            conn.rollback()
            return {"status": "success", "total_due": float(total), "voucher_amount": float(voucher_charged),
                    "remaining_due": float(due), "approved_by": profile["staff_id"]}
        second_payment = None
        amount_paid, change_due, card_last4 = voucher_charged, Decimal("0.00"), None
        if due > 0:
            if second["method"] == "cash":
                if second["cash_tendered"] < due:
                    raise VoucherCheckoutError(f"Not enough cash: the voucher covers ${voucher_charged:.2f} and ${due:.2f} is still due.", 402, "INSUFFICIENT_CASH")
                change_due = second["cash_tendered"] - due
                amount_paid = voucher_charged + second["cash_tendered"]
                second_payment = {"method": "cash", "amount": float(due), "cash_tendered": float(second["cash_tendered"]), "change_due": float(change_due)}
            elif second["method"] == "card":
                try:
                    card_last4 = authorize_card(second["card_number"])
                except CardDeclined as declined:
                    raise VoucherCheckoutError(str(declined), 402, "CARD_DECLINED")
                except ValueError as invalid:
                    raise VoucherCheckoutError(str(invalid), 400, "INVALID_CARD")
                amount_paid = total
                second_payment = {"method": "card", "amount": float(due), "card_last4": card_last4}
            else:
                raise VoucherCheckoutError(f"The voucher covers ${voucher_charged:.2f}. ${due:.2f} is still due by cash or card.", 402, "INSUFFICIENT_VOUCHER_BALANCE")
        remaining = balance - voucher_charged
        cursor.execute("UPDATE financial_aid_vouchers SET balance = %s WHERE voucher_id = %s AND balance >= %s AND active = TRUE", (str(remaining), voucher["voucher_id"], str(voucher_charged)))
        if cursor.rowcount != 1:
            raise VoucherCheckoutError("Voucher balance changed. Try again.", 409)
        for item_id in ids:
            cursor.execute("UPDATE inventory SET stock_quantity = stock_quantity - %s WHERE item_id = %s AND stock_quantity >= %s", (quantities[item_id], item_id, quantities[item_id]))
            if cursor.rowcount != 1:
                raise VoucherCheckoutError("Product stock changed. Try again.", 409)
        for item in items:
            if item["variant_id"] is not None:
                cursor.execute("UPDATE apparel_variants SET stock_quantity = stock_quantity - %s WHERE variant_id = %s AND stock_quantity >= %s", (item["quantity"], item["variant_id"], item["quantity"]))
                if cursor.rowcount != 1:
                    raise VoucherCheckoutError("Apparel stock changed. Try again.", 409)
        sale_id = insert_paid_sale(cursor, items, "voucher", subtotal, tax, total,
                                   amount_paid, change_due, card_last4)
        if second_payment and second_payment["method"] == "cash":
            record_drawer_cash(cursor, due)
        transaction_id = str(uuid.uuid4())
        stamp = datetime.now(timezone.utc).isoformat()
        result = {"status": "success", "payment_method": "voucher", "transaction_id": transaction_id,
                  "subtotal": float(subtotal), "tax": float(tax), "discount": float(discount), "discount_type": discount_info["type"],
                  "total_due": float(total), "voucher_charged": float(voucher_charged), "voucher_remaining": float(remaining),
                  "second_payment": second_payment, "approved_by": staff_id,
                  "receipt": {"transaction_id": transaction_id, "timestamp": stamp,
                              "receipt_text": receipt_text(items, subtotal, tax, total, discount_info, remaining, transaction_id, stamp,
                                                           voucher_charged, second_payment, staff_id)}}
        # Staff approval is saved with the approving staff member's ID.
        cursor.execute("INSERT INTO voucher_approvals (transaction_id, voucher_id, staff_id, voucher_amount) VALUES (%s,%s,%s,%s)", (transaction_id, voucher["voucher_id"], staff_id, str(voucher_charged)))
        cursor.execute("INSERT INTO voucher_payments (request_id, request_hash, transaction_id, voucher_id, sale_id, amount, remaining_balance, response_json) VALUES (%s,%s,%s,%s,%s,%s,%s,%s)", (request_id, request_hash, transaction_id, voucher["voucher_id"], sale_id, str(voucher_charged), str(remaining), json.dumps(result)))
        conn.commit()
        return result
    except Exception:
        conn.rollback()
        raise
    finally:
        if cursor is not None:
            cursor.close()
        conn.close()
