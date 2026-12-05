import io
import unittest
from contextlib import redirect_stdout
from unittest.mock import MagicMock, Mock, patch

import requests

import check_prices


def listing(listing_id):
    return {
        "listing_id": listing_id,
        "external_id": str(listing_id),
        "store_title": f"Game {listing_id}",
        "current_price": 19.99,
    }


class PriceCheckTests(unittest.TestCase):
    def run_checker(self, stores, listings):
        conn = MagicMock()
        cursor = conn.cursor.return_value
        cursor.fetchall.side_effect = listings
        output = io.StringIO()
        with (
            patch.object(check_prices, "STORES", stores),
            patch.object(check_prices, "connection_settings", return_value={}),
            patch.object(check_prices.mysql.connector, "connect", return_value=conn),
            patch.object(check_prices.time, "sleep"),
            redirect_stdout(output),
        ):
            result = check_prices.main()
        logs = [
            call.args[1] for call in cursor.execute.call_args_list
            if "INSERT INTO import_log" in call.args[0]
        ]
        return result, cursor, logs, output.getvalue()

    def test_gog_without_a_price_does_not_fail_the_run(self):
        missing = requests.Response()
        missing.status_code = 400
        missing._content = b'{"error":"PRICES_NOT_FOUND"}'
        with patch.object(check_prices.requests, "get", return_value=missing):
            result, cursor, logs, output = self.run_checker(
                {"GOG": check_prices.gog}, [[listing(1)]]
            )

        self.assertEqual(result, 0)
        cursor.callproc.assert_called_once_with("record_price_check", [1, None, None])
        self.assertEqual(logs[0][2:], (0, "success", None))
        self.assertIn("1 without a price", output)

    def test_store_error_fails_run_even_after_saving_a_price(self):
        def interrupted_store(listings):
            yield listings[0], 9.99, 19.99
            raise requests.HTTPError("429 Too Many Requests")

        def working_store(listings):
            yield listings[0], 4.99, None

        result, cursor, logs, output = self.run_checker(
            {"GOG": interrupted_store, "Steam": working_store},
            [[listing(1), listing(2)], [listing(3)]],
        )

        self.assertEqual(result, 1)
        self.assertEqual(logs[0][2:], (1, "partial", "429 Too Many Requests"))
        self.assertEqual(logs[1][2:], (1, "success", None))
        self.assertEqual(
            [call.args for call in cursor.callproc.call_args_list],
            [
                ("record_price_check", [1, 9.99, 19.99]),
                ("record_price_check", [3, 4.99, None]),
            ],
        )
        self.assertIn("partial: 429 Too Many Requests", output)

    def test_epic_without_a_price_continues_to_next_listing(self):
        def response(element):
            payload = {"data": {"Catalog": {"searchStore": {"elements": [element]}}}}
            return Mock(**{"json.return_value": payload})

        responses = [
            response({"id": "1", "price": None}),
            response({"id": "2", "price": {"totalPrice": {"discountPrice": 0}}}),
        ]
        second_listing = listing(2)
        with (
            patch.object(check_prices.requests, "post", side_effect=responses),
            patch.object(check_prices.time, "sleep"),
        ):
            self.assertEqual(
                list(check_prices.epic([listing(1), second_listing])),
                [(listing(1), None, None), (second_listing, 0.0, None)],
            )


if __name__ == "__main__":
    unittest.main()
