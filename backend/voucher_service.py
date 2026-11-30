"""Financial aid vouchers (Sprint 4).

Built from the code in the three Scrumwise story descriptions, moved from an
in-memory class to the database so balances and approvals survive restarts.

  * Pay with a voucher: the balance goes down by the amount used, and a
    student can never spend more than the voucher holds.
  * Split payment: whatever the voucher does not cover is collected as a
    second payment (cash or card) on the same sale.
  * Staff approval: the sale does not finish until a logged-in staff member
    approves it, and the approval is saved with their ID.
"""


class VoucherError(Exception):
    """A voucher problem the cashier can fix (unknown voucher, no balance left)."""


def get_voucher(cursor, voucher_id):
    """The voucher row as a dict, or None if it does not exist."""
    cursor.execute(
        "SELECT voucher_id, student_id, student_name, balance "
        "FROM financial_aid_vouchers WHERE voucher_id = %s",
        (str(voucher_id).strip(),),
    )
    row = cursor.fetchone()
    if row:
        row["balance"] = round(float(row["balance"]), 2)
    return row


def split_amount(balance, sale_total):
    """Use whatever the voucher holds, up to the full sale total.

    Returns (voucher_used, remaining_due), both rounded to cents.
    """
    balance = round(float(balance), 2)
    sale_total = round(float(sale_total), 2)
    voucher_used = round(min(max(balance, 0.0), sale_total), 2)
    remaining_due = round(sale_total - voucher_used, 2)
    return voucher_used, remaining_due


def redeem(conn, voucher_id, amount):
    """Lower the voucher balance by `amount` in one step.

    The WHERE clause refuses the update if it would take the balance below
    zero, so two checkouts at once can never overspend the voucher.
    """
    amount = round(float(amount), 2)
    if amount <= 0:
        return
    cur = conn.cursor()
    try:
        cur.execute(
            "UPDATE financial_aid_vouchers SET balance = balance - %s "
            "WHERE voucher_id = %s AND balance >= %s",
            (amount, voucher_id, amount),
        )
        if cur.rowcount == 0:
            raise VoucherError(f"Voucher {voucher_id} does not have ${amount:.2f} left.")
        conn.commit()
    finally:
        cur.close()


def record_approval(conn, sale_id, voucher_id, staff_id, voucher_amount):
    """Save who approved the voucher payment, for how much, and when."""
    cur = conn.cursor()
    try:
        cur.execute(
            "INSERT INTO voucher_approvals (sale_id, voucher_id, staff_id, voucher_amount) "
            "VALUES (%s, %s, %s, %s)",
            (sale_id, voucher_id, staff_id, round(float(voucher_amount), 2)),
        )
        conn.commit()
    finally:
        cur.close()
