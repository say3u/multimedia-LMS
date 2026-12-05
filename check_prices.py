"""
check_prices.py

the scheduled price check (a must-have in our design doc). the import
scripts find NEW games by title. This one checks listings due for at
least one watcher using the saved store ID. every price goes through record_price_check, which
logs it to price_history and creates alerts.

    python check_prices.py

runs once and exits. see the README for scheduler setup.
if one store is down the others still get checked.
"""

import sys
import time
from datetime import datetime

import mysql.connector
import requests

from db_config import connection_settings

TIMEOUT = 25
BROWSER = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                         "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"}
EPIC_QUERY = """query q($keywords: String, $country: String!, $count: Int) {
  Catalog { searchStore(keywords: $keywords, country: $country, count: $count) {
    elements { id price(country: $country) { totalPrice {
      discountPrice originalPrice currencyInfo { decimals } } } } } } }"""


def chunks(items, size):
    for i in range(0, len(items), size):
        yield items[i:i + size]


# each of these takes a store's listings and yields
# (listing, price, regular_price) for the ones it got a price for

def steam(listings):
    # price_overview is the one filter steam lets you ask for in bulk
    for group in chunks(listings, 50):
        r = requests.get("https://store.steampowered.com/api/appdetails", timeout=TIMEOUT, params={
            "appids": ",".join(l["external_id"] for l in group), "cc": "us", "filters": "price_overview"})
        r.raise_for_status()
        data = r.json() or {}
        for l in group:
            info = (data.get(l["external_id"]) or {}).get("data")
            # free games come back as an empty list instead of an object
            p = info.get("price_overview") if isinstance(info, dict) else None
            if p and p["currency"] == "USD":
                yield l, p["final"] / 100, p["initial"] / 100
            else:
                yield l, None, None
        time.sleep(1.5)


def gog(listings):
    # gog allows about 200 of these an hour
    for l in listings:
        r = requests.get(f"https://api.gog.com/products/{l['external_id']}/prices",
                         params={"countryCode": "US"}, timeout=TIMEOUT)
        # 404 = not sold anymore, 400 PRICES_NOT_FOUND = gog has the game
        # but no price for it (bundled, not out yet...). skip those, but
        # stop on anything else (rate limit, gog down)
        if r.status_code == 400 and "PRICES_NOT_FOUND" in r.text:
            yield l, None, None
            time.sleep(1)
            continue
        if r.status_code not in (200, 404):
            r.raise_for_status()
        prices = r.json().get("_embedded", {}).get("prices", []) if r.ok else []
        usd = next((p for p in prices if p["currency"]["code"] == "USD"), None)
        if usd:
            yield l, int(usd["finalPrice"].split()[0]) / 100, int(usd["basePrice"].split()[0]) / 100
        else:
            yield l, None, None
        time.sleep(1)


def epic(listings):
    # epic has no lookup by id that we can use, so search the title and
    # only accept the result with the exact id we saved
    for l in listings:
        r = requests.post("https://store.epicgames.com/graphql", headers=BROWSER, timeout=TIMEOUT, json={
            "query": EPIC_QUERY, "variables": {"keywords": l["store_title"], "country": "US", "count": 20}})
        r.raise_for_status()
        payload = r.json()
        if payload.get("errors"):
            raise RuntimeError(f"Epic price lookup failed for {l['external_id']}: {payload['errors'][0]}")
        for e in payload["data"]["Catalog"]["searchStore"]["elements"]:
            if e["id"] == l["external_id"]:
                p = (e.get("price") or {}).get("totalPrice") or {}
                if p.get("discountPrice") is None:
                    yield l, None, None
                    break
                scale = 10 ** (p.get("currencyInfo") or {}).get("decimals", 2)
                regular_price = p.get("originalPrice")
                yield l, p["discountPrice"] / scale, (
                    regular_price / scale if regular_price is not None else None
                )
                break
        else:
            yield l, None, None
        time.sleep(1.5)


def app_store(listings):
    for group in chunks(listings, 100):
        r = requests.get("https://itunes.apple.com/lookup", timeout=TIMEOUT, params={
            "id": ",".join(l["external_id"] for l in group), "country": "us"})
        r.raise_for_status()
        found = {str(x["trackId"]): x for x in r.json()["results"]}
        for l in group:
            x = found.get(l["external_id"])
            if x and x.get("price") is not None and x.get("currency") == "USD":
                yield l, float(x["price"]), None  # apple doesn't give a normal price
            else:
                yield l, None, None
        time.sleep(3)


STORES = {"Steam": steam, "GOG": gog, "Epic Games Store": epic, "Apple App Store": app_store}


def main():
    conn = mysql.connector.connect(**connection_settings())
    cur = conn.cursor(dictionary=True)
    had_errors = False

    for store, check in STORES.items():
        cur.execute("""
            SELECT l.listing_id, l.current_price, gs.external_id, gs.store_title
            FROM listings l
            JOIN platforms p     ON p.platform_id = l.platform_id
            JOIN game_sources gs ON gs.game_id = l.game_id AND gs.platform_id = l.platform_id
            WHERE p.name = %s
              AND EXISTS (
                  SELECT 1 FROM wishlist_price_schedule due
                  WHERE due.listing_id = l.listing_id
                    AND (due.next_check_epoch IS NULL OR due.next_check_epoch <= UNIX_TIMESTAMP())
              )
            ORDER BY l.last_checked_at, l.listing_id
        """, (store,))
        listings = cur.fetchall()
        if not listings:
            continue

        completed, checked, changed, error = 0, 0, 0, None
        try:
            for l, price, regular in check(listings):
                cur.callproc("record_price_check", [l["listing_id"], price, regular])
                completed += 1
                if price is None:
                    continue
                checked += 1
                if l["current_price"] is None or float(l["current_price"]) != round(price, 2):
                    changed += 1
        except Exception as e:  # one store being down shouldn't stop the rest
            error = str(e)[:500]

        status = "success"
        if error is not None:
            status = "partial" if completed else "failed"
            had_errors = True
        cur.execute("""INSERT INTO import_log (source, run_at, items_added, items_updated, status, error_message)
                       VALUES (%s, %s, 0, %s, %s, %s)""",
                    (f"price check: {store}", datetime.now(), checked, status, error))
        conn.commit()
        summary = f"{store}: {checked}/{len(listings)} prices recorded, {changed} changed"
        if error is None:
            summary += f", {completed - checked} without a price"
        else:
            summary += f" ({status}: {error})"
        print(summary, flush=True)

    conn.close()
    return 1 if had_errors else 0


if __name__ == "__main__":
    sys.exit(main())
