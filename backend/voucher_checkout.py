"""Voucher charges use one database transaction; receipt replay makes retries safe."""
import hashlib
import json
import uuid
from collections import defaultdict
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

from discount_service import calculate_discounts, apply_multibuy
from apparel_variants import check_variant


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


def parse_request(data):
    if not isinstance(data, dict):
        raise VoucherCheckoutError("Send a voucher code, student ID, and cart.")
    student_id = data.get("student_id")
    code = data.get("voucher_code")
    if not isinstance(student_id, str) or not student_id.strip() or len(student_id.strip()) > 50:
        raise VoucherCheckoutError("Enter the student ID assigned to the voucher.")
    if not isinstance(code, str) or not 12 <= len(code.strip()) <= 256:
        raise VoucherCheckoutError("Enter a valid voucher code.", 403)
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
    code_hash = hashlib.sha256(code.strip().encode()).hexdigest()
    canonical = {"student_id": student_id.strip(), "employee_id": employee_id.strip(), "cart": lines, "code_hash": code_hash}
    request_hash = hashlib.sha256(json.dumps(canonical, sort_keys=True).encode()).hexdigest()
    expected = money(data["expected_total"]) if "expected_total" in data else None
    return canonical, request_id, request_hash, expected


def receipt_text(items, subtotal, tax, total, discount_info, remaining, transaction_id, stamp):
    lines = ["CAMPUS CHECKOUT RECEIPT", f"Transaction ID: {transaction_id}", f"Date (UTC): {stamp}", "-" * 40]
    for item in items:
        lines.append(f"{item['name']} x{item['quantity']}  ${item['line_total']:.2f}")
        if item.get("bundle_applied"):
            lines.append(f"  Bundle: {item['bundle_trigger']} for ${item['bundle_price']:.2f}")
    lines += ["-" * 40, f"Subtotal: ${subtotal:.2f}"]
    if discount_info["amount"]:
        lines.append(f"{discount_info['type']} Discount: -${discount_info['amount']:.2f}")
    lines += [f"Tax: ${tax:.2f}", f"Total Due: ${total:.2f}", "Payment Method: FINANCIAL AID VOUCHER",
              f"Voucher charged: ${total:.2f}", f"Remaining voucher balance: ${remaining:.2f}"]
    return "\n".join(lines)


def checkout_voucher(connection_factory, data):
    payload, request_id, request_hash, expected = parse_request(data)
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
        cursor.execute(f"SELECT item_id, name, unit_price, category, stock_quantity, tax_rate FROM inventory WHERE item_id IN ({placeholders}) ORDER BY item_id FOR UPDATE", tuple(ids))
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
            items.append({**line, "name": product["name"] + (f" ({variant['color']}, {variant['size']})" if variant else ""),
                          "category": product["category"], "price": price, "tax_rate": float(product["tax_rate"]),
                          "line_total": line_total, "bundle_applied": applied,
                          "bundle_trigger": rule["trigger"] if applied else None,
                          "bundle_price": rule["price"] if applied else None})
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
        if total > balance:
            raise VoucherCheckoutError(f"Payment declined: total ${total:.2f} exceeds the remaining voucher balance of ${balance:.2f}.", 402, "INSUFFICIENT_VOUCHER_BALANCE")
        remaining = balance - total
        cursor.execute("UPDATE financial_aid_vouchers SET balance = %s WHERE voucher_id = %s AND balance >= %s AND active = TRUE", (str(remaining), voucher["voucher_id"], str(total)))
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
        cursor.execute("INSERT INTO sales (payment_method, subtotal, tax, total, amount_paid, change_due, card_last4) VALUES (%s,%s,%s,%s,%s,%s,%s)", ("voucher", str(subtotal), str(tax), str(total), str(total), "0.00", None))
        sale_id = cursor.lastrowid
        for item in items:
            cursor.execute("INSERT INTO sale_items (sale_id, item_id, name, unit_price, quantity, tax_rate, line_total) VALUES (%s,%s,%s,%s,%s,%s,%s)", (sale_id, item["item_id"], item["name"], item["price"], item["quantity"], item["tax_rate"], item["line_total"]))
        transaction_id = str(uuid.uuid4())
        stamp = datetime.now(timezone.utc).isoformat()
        result = {"status": "success", "payment_method": "voucher", "transaction_id": transaction_id,
                  "subtotal": float(subtotal), "tax": float(tax), "discount": float(discount), "discount_type": discount_info["type"],
                  "total_due": float(total), "voucher_charged": float(total), "voucher_remaining": float(remaining),
                  "receipt": {"transaction_id": transaction_id, "timestamp": stamp,
                              "receipt_text": receipt_text(items, subtotal, tax, total, discount_info, remaining, transaction_id, stamp)}}
        cursor.execute("INSERT INTO voucher_payments (request_id, request_hash, transaction_id, voucher_id, sale_id, amount, remaining_balance, response_json) VALUES (%s,%s,%s,%s,%s,%s,%s,%s)", (request_id, request_hash, transaction_id, voucher["voucher_id"], sale_id, str(total), str(remaining), json.dumps(result)))
        conn.commit()
        return result
    except Exception:
        conn.rollback()
        raise
    finally:
        if cursor is not None:
            cursor.close()
        conn.close()
