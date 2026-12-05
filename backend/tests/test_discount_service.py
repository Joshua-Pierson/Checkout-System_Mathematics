import pytest

from discount_service import calculate_discounts, validate_item_discount


def eligible_items():
    return [
        {"category": "art", "line_total": 3.0},
        {"category": "art", "line_total": 1.0},
    ]


def eligibility():
    return {"art": {"student": True, "employee": True}}


def test_student_discount_matches_books_punctuation_and_id_case():
    items = [{"category": "BOOKS!", "line_total": 85.0, "item_discount": 0.0}]
    result = calculate_discounts(
        items,
        "stu1",
        "",
        {"books": {"student": True, "employee": True}},
        {"student": {"type": "percent", "value": 15.0}},
    )
    assert result["type"] == "Student"
    assert result["amount"] == 12.75


def test_employee_discount_matches_mixed_category_case():
    items = [{"category": "  ART SUPPLIES  ", "line_total": 20.0, "item_discount": 0.0}]
    result = calculate_discounts(
        items,
        "",
        "emp1",
        {"art supplies": {"student": False, "employee": True}},
        {"employee": {"type": "percent", "value": 20.0}},
    )
    assert result["type"] == "Employee"
    assert result["amount"] == 4.0


def test_short_student_id_receives_student_profile_discount():
    items = [{"category": "Art Supplies", "line_total": 20.0, "item_discount": 0.0}]
    result = calculate_discounts(
        items,
        "123",
        "",
        {"art supplies": {"student": True, "employee": False}},
        {"student": {"type": "percent", "value": 10.0}},
    )
    assert result["type"] == "Student"
    assert result["id"] == "123"
    assert result["amount"] == 2.0
    assert result["profile_amount"] == 2.0
    assert items[0]["discount"] == 2.0


def test_short_employee_id_receives_employee_profile_discount():
    items = [{"category": "ART SUPPLIES", "line_total": 20.0, "item_discount": 0.0}]
    result = calculate_discounts(
        items,
        "",
        "EMP",
        {"art supplies": {"student": False, "employee": True}},
        {"employee": {"type": "dollar", "value": 5.0}},
    )
    assert result["type"] == "Employee"
    assert result["id"] == "EMP"
    assert result["amount"] == 5.0
    assert result["profile_amount"] == 5.0
    assert items[0]["discount"] == 5.0


def test_percent_discount_calculates_and_never_goes_below_zero():
    items = eligible_items()

    result = calculate_discounts(
        items,
        "S1234",
        "",
        eligibility(),
        {"student": {"type": "percent", "value": 25.0}},
    )

    assert result["amount"] == 1.0
    assert [item["discount"] for item in items] == [0.75, 0.25]
    assert all(item["line_total"] - item["discount"] >= 0 for item in items)


def test_dollar_discount_calculates_and_is_capped_at_eligible_subtotal():
    items = eligible_items()

    result = calculate_discounts(
        items,
        "S1234",
        "",
        eligibility(),
        {"student": {"type": "dollar", "value": 10.0}},
    )

    assert result["amount"] == 4.0
    assert [item["discount"] for item in items] == [3.0, 1.0]
    assert all(item["line_total"] - item["discount"] >= 0 for item in items)


def test_dollar_discount_rejected_above_item_cost():
    with pytest.raises(ValueError, match="cannot exceed"):
        validate_item_discount("dollar", 25.01, 25.00)


def test_percent_discount_rejected_above_100():
    with pytest.raises(ValueError, match="cannot exceed"):
        validate_item_discount("percent", 100.01, 25.00)


def test_discounts_equal_to_line_cost_are_allowed():
    assert validate_item_discount("dollar", 25.00, 25.00) == ("dollar", 25.00)
    assert validate_item_discount("percent", 100.00, 25.00) == ("percent", 100.00)


def test_percent_discount_above_100_is_bounded():
    items = eligible_items()

    result = calculate_discounts(
        items,
        "S1234",
        "",
        eligibility(),
        {"student": {"type": "percent", "value": 150.0}},
    )

    assert result["amount"] == 4.0
    assert all(item["line_total"] - item["discount"] == 0 for item in items)
