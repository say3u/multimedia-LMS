"""
import_catalog.py

fills the catalogue with steam's current best sellers and biggest sales,
so Browse has something to browse. (import_steam.py only pulls the few
games in its list.)

    python import_catalog.py        # about 150 games, takes ~5 minutes
    python import_catalog.py 300

skips games we already have, so it's safe to run again.
"""

import re
import sys
import time

import mysql.connector
import requests

from db_config import connection_settings
from game_matching import find_or_create_game
from import_steam import (get_app_details, get_or_create_platform, log_import, map_app_to_game_row,
                          map_app_to_price, map_app_to_regular_price, upsert_listing)

ADULT_ONLY = 3  # steam's content descriptor for adult-only sexual content


def steam_list(filters, count):
    """appids from one of steam's store lists, in steam's order"""
    ids = []
    for start in range(0, count, 50):
        r = requests.get("https://store.steampowered.com/search/results/", timeout=20, params={
            "category1": 998, "json": 1, "start": start, "count": 50, "cc": "us", **filters})
        r.raise_for_status()
        for item in r.json().get("items", []):
            m = re.search(r"/apps/(\d+)/", item.get("logo", ""))
            if m and m.group(1) not in ids:
                ids.append(m.group(1))
        time.sleep(1)
    return ids[:count]


def main():
    count = int(sys.argv[1]) if len(sys.argv) > 1 else 150
    ids = steam_list({"filter": "topsellers"}, count * 2 // 3)
    ids += [i for i in steam_list({"specials": 1, "filter": "topsellers"}, count) if i not in ids]
    ids = ids[:count]

    conn = mysql.connector.connect(**connection_settings())
    cur = conn.cursor()
    platform_id = get_or_create_platform(cur, "Steam")
    conn.commit()
    cur.execute("SELECT external_id FROM game_sources WHERE platform_id = %s", (platform_id,))
    have = {r[0] for r in cur.fetchall()}
    todo = [i for i in ids if i not in have]
    print(f"{len(ids)} games listed, {len(todo)} new")

    added, skipped = 0, 0
    for appid in todo:
        try:
            data = get_app_details(appid)
            if (data is None or data.get("type") != "game"
                    or ADULT_ONLY in (data.get("content_descriptors") or {}).get("ids", [])):
                skipped += 1
            else:
                game_id = find_or_create_game(cur, map_app_to_game_row(appid, data), platform_id)
                listing_id = upsert_listing(cur, game_id, platform_id)
                conn.commit()
                price = map_app_to_price(data)
                if price is not None:
                    cur.callproc("record_price_check", [listing_id, price, map_app_to_regular_price(data)])
                added += 1
                if added % 25 == 0:
                    print(f"  {added} added", flush=True)
        except Exception as e:  # one bad game shouldn't stop the rest
            conn.rollback()
            skipped += 1
            print(f"  skipped {appid}: {str(e)[:100]}")
        time.sleep(1.6)  # steam allows about 200 of these every 5 minutes

    log_import(cur, added, 0, status="partial" if skipped else "success")
    conn.commit()
    conn.close()
    print(f"done. {added} added, {skipped} skipped")


if __name__ == "__main__":
    main()
