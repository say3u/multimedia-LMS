"""
import_epic.py

pulls game data + current pricing from the Epic Games Store and drops
it into our games/listings tables, same pattern as import_steam.py and
import_gog.py -- then logs a price check through the record_price_check
stored procedure so price_history and price_alerts get exercised too.

Epic has no official public API for store/catalog data at all (unlike
Steam). This uses the same GraphQL endpoint the Epic Games Store
website itself calls in your browser -- it's undocumented, unofficial,
and can change or break without notice. It's the same approach used by
community libraries like epicstore_api.

One extra wrinkle vs Steam/GOG: Epic sometimes puts up anti-bot
protection in front of this endpoint. If requests.get/post starts
getting blocked (403s, weird HTML back instead of JSON), the usual fix
people reach for is swapping the `requests` session for `cloudscraper`
(`pip install cloudscraper`), which handles that challenge. This script
uses plain requests to start since it works most of the time -- swap it
if you start getting blocked.

setup before running this:
1. pip install requests mysql-connector-python python-dotenv
   (add cloudscraper too if you hit anti-bot blocks -- see note above)
2. copy .env.example to a new file called .env (same folder), and put
   your actual mysql password in there. .env is in .gitignore so it
   never gets committed
3. run: python import_epic.py

what it does:
- searches the Epic store's GraphQL endpoint for each title in
  GAME_TITLES below
- unlike Steam/GOG, one search call returns everything we need in one
  shot: title, developer/publisher, description, categories, and
  current USD price -- no separate "details" call required
- links it to the same game from another store if we already have it
  (see game_matching.py), otherwise adds it as a new game, then makes
  sure there's a listings row for its price
- calls the record_price_check() procedure from schema.sql so the price
  also gets logged to price_history AND checked against everyone's
  price_alerts, same as the other importers
- logs the whole run into import_log
"""

import os
import time
import requests
import mysql.connector
from datetime import datetime
from dotenv import load_dotenv

from db_config import connection_settings
from game_matching import find_or_create_game

load_dotenv()  # reads the .env file (if present) into the environment

# ----------------------------
# CONFIG
# ----------------------------
# connection comes from db_config.py -- DATABASE_URL on railway, otherwise
# the DB_ values in .env (raises a clear error if the password is missing)
DB_CONFIG = connection_settings()

# games to pull for testing -- swap these out for whatever, or wire this
# up to read from a real wishlist table instead of a hardcoded list later
GAME_TITLES = [
    "Control",
    "Death Stranding",
    "Subnautica",
]

# small delay between games to be a reasonable citizen -- Epic doesn't
# publish a documented rate limit like GOG does, so this is just being
# polite rather than tuned to a known number
REQUEST_DELAY_SECONDS = 2

# has to be store.epicgames.com directly -- the old www.epicgames.com
# url redirects here, and the redirect drops the POST body, so epic was
# getting an empty query and sending back 400 Bad Request
EPIC_GRAPHQL_URL = "https://store.epicgames.com/graphql"

# a real browser UA helps somewhat with Epic's anti-bot layer -- see
# the cloudscraper note at the top of this file if this isn't enough
HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    ),
    "Content-Type": "application/json",
}

# this is the same searchStore query the Epic Games Store website
# itself sends -- reverse-engineered/documented by community projects
# like epicstore_api. one call gets us title, seller, description,
# categories, custom attributes (dev/publisher), and price all at once
SEARCH_STORE_QUERY = """
query searchStoreQuery(
  $keywords: String,
  $country: String!,
  $locale: String,
  $count: Int
) {
  Catalog {
    searchStore(
      keywords: $keywords,
      country: $country,
      locale: $locale,
      count: $count
    ) {
      elements {
        id
        namespace
        title
        description
        effectiveDate
        productSlug
        urlSlug
        seller { name }
        keyImages { type url }
        customAttributes { key value }
        categories { path }
        price(country: $country) {
          totalPrice {
            discountPrice
            originalPrice
            currencyCode
            currencyInfo { decimals }
          }
        }
      }
    }
  }
}
"""


def search_game(title):
    """looks up a game by name using Epic's storefront GraphQL endpoint
    -- the same one store.epicgames.com calls when you use the search
    box. returns the best matching element (a dict), or None if
    nothing came up. asks for a few results and prefers the base game
    (category "games/edition/base") so we don't grab a dlc/add-on"""
    resp = requests.post(
        EPIC_GRAPHQL_URL,
        headers=HEADERS,
        json={
            "query": SEARCH_STORE_QUERY,
            "variables": {
                "keywords": title,
                "country": "US",
                "locale": "en-US",
                "count": 5,
            },
        },
    )
    resp.raise_for_status()
    payload = resp.json()
    elements = (
        payload.get("data", {})
        .get("Catalog", {})
        .get("searchStore", {})
        .get("elements", [])
    )
    def paths(e):
        return {c.get("path") for c in e.get("categories") or []}

    for want in ("games/edition/base", "games"):
        for e in elements:
            if want in paths(e):
                return e
    return None


def map_app_to_game_row(element):
    """takes one element from Epic's search response and pulls out
    just what our games table cares about. developer/publisher aren't
    real fields on the element -- they're buried in a generic
    key/value customAttributes list, so we dig those out here"""
    release_year = None
    effective_date = element.get("effectiveDate") or ""
    if len(effective_date) >= 4 and effective_date[:4].isdigit():
        release_year = int(effective_date[:4])

    attrs = {a["key"]: a["value"] for a in element.get("customAttributes", []) if a.get("key")}
    developer = attrs.get("developerName")
    publisher = attrs.get("publisherName") or (element.get("seller") or {}).get("name")

    images = {i["type"]: i["url"] for i in element.get("keyImages") or []}
    slug = element.get("productSlug") or element.get("urlSlug") or ""

    return {
        "title": element.get("title"),
        # epic's "categories" are store paths like "games/edition/base",
        # not real genres, so leave it empty -- steam/gog fill it in when
        # they have the same game (see game_matching.py)
        "genre": None,
        "developer": developer,
        "publisher": publisher,
        "release_year": release_year,
        "synopsis": element.get("description"),
        "external_id": element.get("id"),
        "icon_url": images.get("OfferImageTall"),
        "banner_url": images.get("OfferImageWide"),
        "source_url": f"https://store.epicgames.com/p/{slug}" if slug else None,
    }


def map_app_to_price(element):
    """pulls current price out of the same search element. epic gives
    prices as integers in minor units (cents, mostly) alongside a
    currencyInfo.decimals field telling you how many places to shift --
    games with no active store price (delisted, region-locked) come
    back with price data missing entirely, so we handle that instead
    of crashing on a missing key"""
    price_block = (element.get("price") or {}).get("totalPrice")
    if not price_block:
        return None
    decimals = (price_block.get("currencyInfo") or {}).get("decimals", 2)
    discount_price = price_block.get("discountPrice")
    if discount_price is None:
        return None
    return discount_price / (10 ** decimals)


def map_app_to_regular_price(element):
    """the normal non-sale price, so we can show % off. epic calls it
    originalPrice -- same as discountPrice when the game isn't on sale"""
    price_block = (element.get("price") or {}).get("totalPrice")
    if not price_block or price_block.get("originalPrice") is None:
        return None
    decimals = (price_block.get("currencyInfo") or {}).get("decimals", 2)
    return price_block["originalPrice"] / (10 ** decimals)


def get_or_create_platform(cursor, name):
    """makes sure the platform row exists (e.g. 'Epic Games Store') and
    returns its platform_id. INSERT IGNORE means this is a no-op if
    it's already there instead of throwing a duplicate key error"""
    cursor.execute(
        "INSERT IGNORE INTO platforms (name) VALUES (%s)", (name,)
    )
    cursor.execute(
        "SELECT platform_id FROM platforms WHERE name = %s", (name,)
    )
    return cursor.fetchone()[0]


def upsert_listing(cursor, game_id, platform_id):
    """makes sure a listings row exists for this (game, platform) combo
    and returns its listing_id. we don't set the price here -- that
    happens through record_price_check so it goes through price_history
    properly instead of getting silently overwritten"""
    cursor.execute(
        "INSERT IGNORE INTO listings (game_id, platform_id) VALUES (%s, %s)",
        (game_id, platform_id)
    )
    cursor.execute(
        "SELECT listing_id FROM listings WHERE game_id = %s AND platform_id = %s",
        (game_id, platform_id)
    )
    return cursor.fetchone()[0]


def log_import(cursor, added, updated, status="success", error=None):
    """writes one row to import_log for this run"""
    sql = """
        INSERT INTO import_log (source, run_at, items_added, items_updated, status, error_message)
        VALUES (%s, %s, %s, %s, %s, %s)
    """
    cursor.execute(sql, ("epic", datetime.now(), added, updated, status, error))


def main():
    print("connecting to epic...")

    conn = mysql.connector.connect(**DB_CONFIG)
    cursor = conn.cursor()

    epic_platform_id = get_or_create_platform(cursor, "Epic Games Store")

    added_count = 0
    updated_count = 0

    try:
        for title in GAME_TITLES:
            element = search_game(title)
            if element is None:
                print(f"  no epic match for: {title}")
                continue

            row = map_app_to_game_row(element)
            price = map_app_to_price(element)
            regular_price = map_app_to_regular_price(element)

            game_id = find_or_create_game(cursor, row, epic_platform_id)
            listing_id = upsert_listing(cursor, game_id, epic_platform_id)

            if price is not None:
                # this is the stored procedure from schema.sql -- it logs
                # the price to price_history, updates listings.current_price,
                # AND checks/triggers anyone's price_alerts, all as one
                # transaction -- same as the steam/gog importers
                cursor.callproc("record_price_check", [listing_id, price, regular_price])
                print(f"  {row['title']}: ${price:.2f}")
            else:
                print(f"  {row['title']}: no price available")

            added_count += 1  # not distinguishing added vs updated here since
                               # find_or_create_game/upsert_listing don't tell us --
                               # good enough for the starter version

            time.sleep(REQUEST_DELAY_SECONDS)  # be polite to epic's endpoint

        log_import(cursor, added_count, updated_count, status="success")
        conn.commit()
        print(f"\ndone. processed {added_count} games")

    except Exception as e:
        conn.rollback()
        log_import(cursor, added_count, updated_count, status="failed", error=str(e))
        conn.commit()
        print(f"something broke: {e}")
        raise

    finally:
        cursor.close()
        conn.close()


if __name__ == "__main__":
    main()