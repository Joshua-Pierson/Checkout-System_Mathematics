import main


def test_cart_calculation_returns_404_for_unknown_item(monkeypatch):
    class Cursor:
        closed = False

        def execute(self, query, parameters):
            assert "WHERE item_id = %s" in query
            assert parameters == (9999,)

        def fetchone(self):
            return None

        def close(self):
            self.closed = True

    class Connection:
        closed = False

        def __init__(self):
            self.test_cursor = Cursor()

        def cursor(self, dictionary=False):
            assert dictionary is True
            return self.test_cursor

        def is_connected(self):
            return True

        def close(self):
            self.closed = True

    connection = Connection()
    monkeypatch.setattr(main, "get_db_connection", lambda: connection)
    monkeypatch.setattr(main.discount_dao_manager, "get_multibuy_rules", lambda: {})

    response = main.app.test_client().post(
        "/api/cart/calculate",
        json={"items": [{"item_id": 9999, "quantity": 1}]},
    )

    assert response.status_code == 404
    assert response.get_json() == {
        "status": "error",
        "message": "Item 9999 not found.",
    }
    assert connection.test_cursor.closed
    assert connection.closed
