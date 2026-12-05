"""Shared record of the cash in the checkout drawer."""
import re
from decimal import Decimal


class DrawerConflict(Exception):
    """The drawer changed after the manager opened its settings."""


def _cents(value):
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{1,7}(?:\.[0-9]{1,2})?", value):
        raise ValueError("Enter a nonnegative dollar amount with up to two decimal places.")
    return int(Decimal(value) * 100)


def _read(cursor, lock=False):
    query = "SELECT balance_cents, threshold_cents, version FROM cash_drawer WHERE drawer_id = 1"
    cursor.execute(query + (" FOR UPDATE" if lock else ""))
    drawer = cursor.fetchone()
    drawer["low_change"] = (
        drawer["balance_cents"] is not None and drawer["balance_cents"] < drawer["threshold_cents"]
    )
    return drawer


def cash_drawer_status(connect, settings=None):
    """Read the drawer or save manager settings under a row lock."""
    if settings is not None:
        threshold = _cents(settings.get("threshold"))
        counted_cash = _cents(settings["counted_cash"]) if "counted_cash" in settings else None
        version = settings.get("expected_version")
        if type(version) is not int or version < 0:
            raise ValueError("Reload the drawer settings before saving.")

    conn = connect()
    try:
        cursor = conn.cursor(dictionary=True)
        try:
            if settings is None:
                return _read(cursor)

            conn.start_transaction()
            current = _read(cursor, lock=True)
            if version != current["version"]:
                raise DrawerConflict("The drawer changed. Reload the settings and recount the cash before saving.")
            balance = current["balance_cents"] if counted_cash is None else counted_cash
            cursor.execute(
                "UPDATE cash_drawer SET balance_cents = %s, threshold_cents = %s, version = version + 1 "
                "WHERE drawer_id = 1", (balance, threshold),
            )
            result = _read(cursor)
            conn.commit()
            return result
        except Exception:
            if settings is not None:
                conn.rollback()
            raise
        finally:
            cursor.close()
    finally:
        conn.close()


def record_drawer_cash(cursor, net_cash):
    """Add cash retained after change on the same transaction as the sale."""
    cents = int(Decimal(str(net_cash)) * 100)
    if cents:
        cursor.execute(
            "UPDATE cash_drawer SET balance_cents = balance_cents + %s, version = version + 1 "
            "WHERE drawer_id = 1", (cents,),
        )
