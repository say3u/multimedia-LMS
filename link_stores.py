"""
link_stores.py

most of our catalogue came from steam's best sellers (import_catalog.py),
so those games only have a steam price even when they're also on GOG and
epic. this goes through every game we already have, looks it up on GOG
and epic, and adds that store's price when it finds the SAME game.

"the same game" = exact title match after the same cleanup the importers
use (game_matching.normalize_title), and it has to be a full game, not
DLC or a soundtrack. editions with different names won't link
("Deluxe Edition" vs the plain game) -- better to miss a few than to
compare the wrong things.

    python link_stores.py

safe to run again: stores a game is already linked to get skipped.
after this, check_prices.py keeps the new prices up to date.
"""

import time
from datetime import datetime

import mysql.connector
import requests

import import_Epic as epic
import import_GOG as gog
from db_config import connection_settings
from game_matching import normalize_title


def gog_matches(title):
    """GOG catalog results that are games, not dlc / soundtracks"""
    r = requests.get(gog.GOG_CATALOG_URL, timeout=20, params={
        "query": f"like:{title}", "limit": 10, "countryCode": "US", "locale": "en-US", "currencyCode": "USD"})
    r.raise_for_status()
    for p in r.json().get("products", []):
        if p.get("productType") == "game":
            yield {
                "external_id": str(p["id"]), "title": p.get("title"),
                "url": p.get("storeLink") or f"https://www.gog.com/game/{p.get('slug', '')}",
                "price": gog.map_app_to_price(p), "regular": gog.map_app_to_regular_price(p),
            }


def epic_matches(title):
    """epic store results that are base games"""
    r = requests.post(epic.EPIC_GRAPHQL_URL, headers=epic.HEADERS, timeout=20, json={
        "query": epic.SEARCH_STORE_QUERY,
        "variables": {"keywords": title, "country": "US", "locale": "en-US", "count": 10}})
    r.raise_for_status()
    for e in r.json()["data"]["Catalog"]["searchStore"]["elements"]:
        paths = {c.get("path") for c in e.get("categories") or []}
        if "games/edition/base" in paths or paths == {"games"}:
            slug = e.get("productSlug") or e.get("urlSlug")
            yield {
                "external_id": e["id"], "title": e.get("title"),
                "url": f"https://store.epicgames.com/p/{slug}" if slug else None,
                "price": epic.map_app_to_price(e), "regular": epic.map_app_to_regular_price(e),
            }


STORES = [("GOG", gog_matches, 1.0), ("Epic Games Store", epic_matches, 1.5)]


def main():
    conn = mysql.connector.connect(**connection_settings())
    cur = conn.cursor()
    totals = {}

    for store, search, wait in STORES:
        cur.execute("INSERT IGNORE INTO platforms (name) VALUES (%s)", (store,))
        cur.execute("SELECT platform_id FROM platforms WHERE name = %s", (store,))
        platform_id = cur.fetchone()[0]
        conn.commit()

        # imported games that don't have this store yet
        cur.execute("""
            SELECT g.game_id, g.title, g.match_title FROM games g
            WHERE g.submitted_by IS NULL
              AND NOT EXISTS (SELECT 1 FROM game_sources gs WHERE gs.game_id = g.game_id AND gs.platform_id = %s)
            ORDER BY g.game_id
        """, (platform_id,))
        games = cur.fetchall()
        print(f"{store}: checking {len(games)} games", flush=True)

        linked, failed = 0, 0
        for game_id, title, match_title in games:
            try:
                hit = next((m for m in search(title) if normalize_title(m["title"]) == match_title), None)
                if hit:
                    # INSERT IGNORE: if this store id is already linked to
                    # another game, leave it alone instead of moving it
                    cur.execute("""
                        INSERT IGNORE INTO game_sources (game_id, platform_id, external_id, store_title, source_url)
                        VALUES (%s, %s, %s, %s, %s)""",
                        (game_id, platform_id, hit["external_id"], hit["title"], hit["url"]))
                    if cur.rowcount:
                        cur.execute("INSERT IGNORE INTO listings (game_id, platform_id, listing_url) VALUES (%s, %s, %s)",
                                    (game_id, platform_id, hit["url"]))
                        cur.execute("SELECT listing_id FROM listings WHERE game_id = %s AND platform_id = %s",
                                    (game_id, platform_id))
                        listing_id = cur.fetchone()[0]
                        conn.commit()
                        if hit["price"] is not None:
                            cur.callproc("record_price_check", [listing_id, hit["price"], hit["regular"]])
                        linked += 1
                        print(f"  + {title}: ${hit['price']}" if hit["price"] is not None else f"  + {title}", flush=True)
                    conn.commit()
            except Exception as e:  # one bad lookup shouldn't stop the rest
                conn.rollback()
                failed += 1
                if failed <= 3:
                    print(f"  ! {title}: {str(e)[:100]}")
            time.sleep(wait)

        cur.execute("""INSERT INTO import_log (source, run_at, items_added, items_updated, status, error_message)
                       VALUES (%s, %s, %s, 0, %s, %s)""",
                    (f"link stores: {store}", datetime.now(), linked,
                     "partial" if failed else "success", f"{failed} lookups failed" if failed else None))
        conn.commit()
        totals[store] = (linked, len(games), failed)

    conn.close()
    print()
    for store, (linked, checked, failed) in totals.items():
        print(f"{store}: linked {linked} of {checked} games" + (f" ({failed} lookups failed)" if failed else ""))


if __name__ == "__main__":
    main()
