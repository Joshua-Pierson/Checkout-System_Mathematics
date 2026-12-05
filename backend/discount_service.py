def verify_student_id(student_id):
    return isinstance(student_id, str) and bool(student_id.strip())

def verify_employee_id(employee_id):
    return isinstance(employee_id, str) and bool(employee_id.strip())


def _canonical_category(category):
    return "".join(ch for ch in str(category).strip().lower() if ch.isalnum() or ch.isspace()).strip()


def validate_item_discount(discount_type, discount_value, line_total):
    """Validate an item discount against the maximum cost it may remove."""
    if discount_type not in ("percent", "dollar"):
        raise ValueError("Choose percent or dollar.")
    try:
        value = float(discount_value)
    except (TypeError, ValueError):
        raise ValueError("Enter a valid discount amount.")
    if not 0 <= value:
        raise ValueError("Discount amount cannot be negative.")
    if discount_type == "percent" and value > 100:
        raise ValueError("Percent-off cannot exceed 100%.")
    if discount_type == "dollar" and value > round(max(float(line_total), 0.0), 2):
        raise ValueError("Dollar-off cannot exceed the item line cost.")
    return discount_type, round(value, 2)


def apply_item_discount(line_total, discount_type, discount_value):
    """Apply one item sale or judgment discount without reducing below zero."""
    line_total = round(max(float(line_total), 0.0), 2)
    try:
        value = float(discount_value)
    except (TypeError, ValueError):
        return 0.0
    value = max(value, 0.0)
    if discount_type == "percent":
        value = min(value, 100.0)
        return round(min(line_total, line_total * value / 100.0), 2)
    if discount_type == "dollar":
        return round(min(line_total, value), 2)
    return 0.0


def apply_multibuy(price, quantity, rule):
    """Calculates the base line total applying multi-buy bundles if eligible."""
    if rule and quantity >= rule["trigger"]:
        bundles = quantity // rule["trigger"]
        remainder = quantity % rule["trigger"]
        line_total = (bundles * rule["price"]) + (remainder * price)
        return round(line_total, 2), True
    return round(price * quantity, 2), False

def _normalize_discount_rule(rule):
    """Returns a bounded discount rule so configuration cannot create negative totals."""
    if not isinstance(rule, dict):
        return {"type": "dollar", "value": 0.0}

    discount_type = rule.get("type")
    try:
        value = float(rule.get("value", 0.0))
    except (TypeError, ValueError):
        value = 0.0

    if discount_type == "percent":
        value = min(max(value, 0.0), 100.0)
    elif discount_type == "dollar":
        value = max(value, 0.0)
    else:
        return {"type": "dollar", "value": 0.0}
    return {"type": discount_type, "value": value}


def _apply_line_discounts(receipt_items, eligibility_map, profile, rule, eligible_total, total_savings):
    """Distributes the winning global discount across eligible line items."""
    remaining_savings = round(max(total_savings, 0.0), 2)
    allocated_savings = 0.0

    eligible_items = []
    normalized_eligibility = {
        _canonical_category(category): settings
        for category, settings in eligibility_map.items()
    }
    for item in receipt_items:
        category = _canonical_category(item.get("category", ""))
        if normalized_eligibility.get(category, {}).get(profile, profile == "employee"):
            eligible_items.append(item)

    for index, item in enumerate(eligible_items):
        existing_discount = round(max(item.get("discount", 0.0), 0.0), 2)
        line_tot = round(max(item["line_total"] - existing_discount, 0.0), 2)

        if rule["type"] == "percent":
            item_disc = round(line_tot * (rule["value"] / 100.0), 2)
        elif index == len(eligible_items) - 1:
            item_disc = remaining_savings
        elif eligible_total > 0:
            weight = line_tot / eligible_total
            item_disc = round(weight * total_savings, 2)
        else:
            item_disc = 0.0

        item_disc = round(max(0.0, min(item_disc, line_tot, remaining_savings)), 2)
        item["discount"] = round(existing_discount + item_disc, 2)
        remaining_savings = round(remaining_savings - item_disc, 2)
        allocated_savings = round(allocated_savings + item_disc, 2)

    return allocated_savings

def calculate_discounts(receipt_items, student_id, employee_id, eligibility_map, discount_rules):
    """
    Evaluates dynamic percentage and flat-dollar rulesets against bundled line subtotals.
    """
    is_student = verify_student_id(student_id)
    is_employee = verify_employee_id(employee_id)
    
    stud_rule = _normalize_discount_rule(discount_rules.get("student", {"type": "percent", "value": 15.0}))
    emp_rule = _normalize_discount_rule(discount_rules.get("employee", {"type": "percent", "value": 20.0}))
    
    stud_eligible_total = 0.0
    emp_eligible_total = 0.0
    
    for item in receipt_items:
        item["discount"] = round(max(item.get("item_discount", 0.0), 0.0), 2)

    normalized_eligibility = {
        _canonical_category(category): settings
        for category, settings in eligibility_map.items()
    }
    for item in receipt_items:
        cat = _canonical_category(item.get("category", ""))
        line_tot = max(item["line_total"] - item.get("discount", 0.0), 0.0)
        if normalized_eligibility.get(cat, {}).get("student", False):
            stud_eligible_total += line_tot
        if normalized_eligibility.get(cat, {}).get("employee", True):
            emp_eligible_total += line_tot

    item_savings = round(sum(max(item.get("discount", 0.0), 0.0) for item in receipt_items), 2)

    stud_savings = 0.0
    if is_student and stud_eligible_total > 0:
        if stud_rule["type"] == "percent":
            stud_savings = stud_eligible_total * (stud_rule["value"] / 100.0)
        else:
            stud_savings = min(stud_rule["value"], stud_eligible_total)

    emp_savings = 0.0
    if is_employee and emp_eligible_total > 0:
        if emp_rule["type"] == "percent":
            emp_savings = emp_eligible_total * (emp_rule["value"] / 100.0)
        else:
            emp_savings = min(emp_rule["value"], emp_eligible_total)

    stud_savings = round(stud_savings, 2)
    emp_savings = round(emp_savings, 2)
    
    if emp_savings > 0 and emp_savings >= stud_savings:
        allocated = _apply_line_discounts(receipt_items, eligibility_map, "employee", emp_rule, emp_eligible_total, emp_savings)
        for item in receipt_items:
            item["profile_discount"] = round(max(item["discount"] - item.get("item_discount", 0.0), 0.0), 2)
        return {"type": "Employee", "id": employee_id, "amount": round(item_savings + allocated, 2), "profile_amount": allocated, "profile_type": emp_rule["type"], "profile_value": emp_rule["value"]}

    elif stud_savings > 0:
        allocated = _apply_line_discounts(receipt_items, eligibility_map, "student", stud_rule, stud_eligible_total, stud_savings)
        for item in receipt_items:
            item["profile_discount"] = round(max(item["discount"] - item.get("item_discount", 0.0), 0.0), 2)
        return {"type": "Student", "id": student_id, "amount": round(item_savings + allocated, 2), "profile_amount": allocated, "profile_type": stud_rule["type"], "profile_value": stud_rule["value"]}

    for item in receipt_items:
        item["profile_discount"] = 0.0
    return {"type": None, "id": None, "amount": item_savings, "profile_amount": 0.0, "profile_type": None, "profile_value": None}