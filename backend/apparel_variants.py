"""Apparel size/color tracking (Sprint 3 - Hien).

Story: "As a system, I can track apparel by size and color."
Each size + color combination has its own stock, so a medium navy hoodie
and a large navy hoodie are counted separately.

A cart line may include "variant_id". When it does, checkout checks and
lowers that variant's stock as well as the item's total stock.
"""

# The frontend now sends actual variant IDs; enforce selection on the server.
REQUIRE_VARIANT_FOR_APPAREL = True


def _variant_json(row):
    return {
        "variant_id": row["variant_id"],
        "item_id": row["item_id"],
        "size": row["size"],
        "color": row["color"],
        "stock_quantity": int(row["stock_quantity"]),
    }


def list_variants(cursor, item_id):
    """All size/color combinations for one item, smallest size first."""
    cursor.execute(
        "SELECT variant_id, item_id, size, color, stock_quantity "
        "FROM apparel_variants WHERE item_id = %s "
        "ORDER BY color, FIELD(size, 'XS','S','M','L','XL','XXL'), size",
        (item_id,),
    )
    return [_variant_json(r) for r in cursor.fetchall()]


def check_variant(cursor, item_id, variant_id, quantity):
    """Validate a cart line's variant.

    Returns (variant_dict_or_None, error_message_or_None, http_status).
    """
    if variant_id is None:
        if REQUIRE_VARIANT_FOR_APPAREL:
            cursor.execute("SELECT COUNT(*) AS n FROM apparel_variants WHERE item_id = %s", (item_id,))
            if cursor.fetchone()["n"] > 0:
                return None, f"Choose a size and color for item {item_id}.", 400
            cursor.execute("SELECT category FROM inventory WHERE item_id = %s", (item_id,))
            item = cursor.fetchone()
            if item and item["category"].strip().lower() == "apparel":
                return None, f"No size/color inventory configured for item {item_id}. Ask staff to configure it.", 409
        return None, None, 200

    cursor.execute(
        "SELECT variant_id, item_id, size, color, stock_quantity "
        "FROM apparel_variants WHERE variant_id = %s",
        (variant_id,),
    )
    row = cursor.fetchone()
    if not row or int(row["item_id"]) != int(item_id):
        return None, f"Variant {variant_id} not found for item {item_id}.", 404
    if int(row["stock_quantity"]) < int(quantity):
        return None, f"Only {row['stock_quantity']} left in {row['color']}, size {row['size']}.", 409
    return _variant_json(row), None, 200


def decrement_variant(conn, variant_id, quantity):
    """Atomically lower one variant's stock; fails if not enough left."""
    cur = conn.cursor()
    try:
        cur.execute(
            "UPDATE apparel_variants SET stock_quantity = stock_quantity - %s "
            "WHERE variant_id = %s AND stock_quantity >= %s",
            (quantity, variant_id, quantity),
        )
        conn.commit()
        if cur.rowcount == 0:
            raise ValueError(f"Insufficient stock for variant {variant_id}.")
    finally:
        cur.close()


def normalize_cart(lines):
    """Merge duplicate selections before validating stock or applying pricing."""
    if not isinstance(lines, list) or not lines or len(lines) > 200:
        raise ValueError("Cart must contain 1–200 lines.")
    groups = {}
    for line in lines:
        if not isinstance(line, dict):
            raise ValueError("Invalid cart line.")
        item_id, quantity = line.get("item_id"), line.get("quantity", 1)
        variant_id = line.get("variant_id")
        if type(item_id) is not int or item_id <= 0 or type(quantity) is not int or not 1 <= quantity <= 100000:
            raise ValueError("Item IDs and quantities must be positive whole numbers.")
        if variant_id is not None and (type(variant_id) is not int or variant_id <= 0):
            raise ValueError("Invalid variant ID.")
        key = (item_id, variant_id)
        existing = groups.get(key)
        if existing:
            existing["quantity"] += quantity
        else:
            discount_type = line.get("discount_type")
            discount_value = line.get("discount_value")
            staff_id = line.get("staff_id")
            pin = line.get("pin")
            groups[key] = {
                "quantity": quantity,
                "discount_type": discount_type,
                "discount_value": discount_value,
                "staff_id": staff_id,
                "pin": pin,
            }
    return [{"item_id": item_id, "variant_id": variant_id,
             "quantity": group["quantity"],
             **({"discount_type": group["discount_type"]} if group["discount_type"] else {}),
             **({"discount_value": group["discount_value"]} if group["discount_value"] is not None else {}),
             **({"staff_id": group["staff_id"]} if group["staff_id"] else {}),
             **({"pin": group["pin"]} if group["pin"] else {})}
            for (item_id, variant_id), group in sorted(groups.items(), key=lambda pair: (pair[0][0], pair[0][1] or 0))]


def consume_stock(cursor, items):
    """Use the checkout transaction for BOTH stock counters; never commit here."""
    quantities = {}
    for item in items:
        quantities[item["item_id"]] = quantities.get(item["item_id"], 0) + item["quantity"]
    for item_id, quantity in sorted(quantities.items()):
        cursor.execute("UPDATE inventory SET stock_quantity = stock_quantity - %s WHERE item_id = %s AND stock_quantity >= %s", (quantity, item_id, quantity))
        if cursor.rowcount != 1:
            raise ValueError(f"Insufficient stock for item {item_id}.")
    for item in items:
        if item.get("variant_id") is not None:
            cursor.execute("UPDATE apparel_variants SET stock_quantity = stock_quantity - %s WHERE variant_id = %s AND stock_quantity >= %s", (item["quantity"], item["variant_id"], item["quantity"]))
            if cursor.rowcount != 1:
                raise ValueError(f"Insufficient stock for variant {item['variant_id']}.")
