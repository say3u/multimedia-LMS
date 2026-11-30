"""
backend/routes/browse.py

the catalogue page (filters, sorting, pages), the search suggestions, and
adding a game from steam when we don't have it yet -- from the design doc:
"pull games from outside sources instead of producing an empty result".
"""

import re
import time

import requests
from flask import Blueprint, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required

from game_matching import find_or_create_game, normalize_title
from import_steam import (get_app_details, get_or_create_platform, map_app_to_game_row,
                          map_app_to_price, map_app_to_regular_price, upsert_listing)

from ..db import query
from ..extensions import db
from .games import closest_games, is_initials
from .watchlist import STORE_TYPES

browse_bp = Blueprint("browse", __name__)

PAGE_SIZE = 30
ADULT_ONLY = 3  # steam's content descriptor for adult-only sexual content

# whitelisted, nothing from the request goes into ORDER BY
SORTS = {
    "popular":    "watchers DESC, game_id",
    "discount":   "discount_percent IS NULL, discount_percent DESC, game_id",
    "price_asc":  "best_price IS NULL, best_price, title",
    "price_desc": "best_price IS NULL, best_price DESC, title",
    "new":        "release_year IS NULL, release_year DESC, game_id DESC",
    "name":       "title",
}

# one row per game with its cheapest price (from the kind of store you
# picked, if you picked one) and how many people have it on a wishlist
GAMES_SQL = """
    SELECT
        g.game_id, g.title, g.genre, g.developer, g.release_year,
        g.icon_url, g.banner_url, g.base_game_id,
        b.current_price AS best_price, b.regular_price, b.store,
        CASE WHEN b.regular_price > b.current_price
             THEN ROUND((b.regular_price - b.current_price) / b.regular_price * 100)
        END AS discount_percent,
        (SELECT COUNT(*) FROM user_games w
         WHERE w.game_id = g.game_id AND w.status = 'want_to_play') AS watchers,
        (SELECT mine.status FROM user_games mine
         WHERE mine.game_id = g.game_id AND mine.user_id = %(user)s) AS my_status
    FROM games g
    LEFT JOIN (
        SELECT l.game_id, l.current_price, l.regular_price, p.name AS store,
               ROW_NUMBER() OVER (PARTITION BY l.game_id ORDER BY l.current_price, p.name) AS rn
        FROM listings l
        JOIN platforms p ON p.platform_id = l.platform_id
        WHERE l.current_price IS NOT NULL
          AND (%(type)s IS NULL OR p.platform_type = %(type)s)
    ) b ON b.game_id = g.game_id AND b.rn = 1
    WHERE (%(type)s IS NULL OR b.game_id IS NOT NULL)
      AND (%(genre)s IS NULL OR FIND_IN_SET(%(genre)s, REPLACE(g.genre, ', ', ',')))
      AND (%(tag)s IS NULL OR EXISTS (
            SELECT 1 FROM game_tags gt JOIN tags t ON t.tag_id = gt.tag_id
            WHERE gt.game_id = g.game_id AND t.name = %(tag)s))
"""


@browse_bp.get("/browse")
@jwt_required(optional=True)
def browse():
    args = request.args
    sort = args.get("sort", "popular")
    store_type = args.get("store_type") or None
    if sort not in SORTS:
        return jsonify(error=f"sort must be one of: {', '.join(SORTS)}"), 400
    if store_type and store_type not in STORE_TYPES:
        return jsonify(error=f"store_type must be one of: {', '.join(STORE_TYPES)}"), 400
    page = max(1, min(args.get("page", 1, type=int) or 1, 10000))
    max_price = args.get("max_price", type=float)

    identity = get_jwt_identity()
    params = {
        "user": int(identity) if identity else None,
        "type": store_type,
        "genre": args.get("genre") or None,
        "tag": (args.get("tag") or "").strip().lower() or None,
        "max": max_price,
        "limit": PAGE_SIZE,
        "offset": (page - 1) * PAGE_SIZE,
    }
    sql, order = GAMES_SQL, SORTS[sort]

    typed = normalize_title(args.get("q", ""))
    if typed:
        ids = [g.game_id for g in closest_games(typed, 200)]
        if not ids:
            return jsonify(total=0, page=1, pages=0, games=[])
        sql += " AND g.game_id IN %(ids)s"
        params["ids"] = ids
        if sort == "popular":  # when searching, the default is best match first
            order = "FIELD(game_id, " + ", ".join(str(int(i)) for i in ids) + ")"

    rows = query(
        f"""
        SELECT found.*, COUNT(*) OVER () AS total
        FROM ({sql}) found
        WHERE (%(max)s IS NULL OR best_price <= %(max)s)
          {"AND discount_percent > 0" if args.get("on_sale") == "1" else ""}
        ORDER BY {order}
        LIMIT %(limit)s OFFSET %(offset)s
        """,
        params,
    )
    total = rows[0]["total"] if rows else 0
    for r in rows:
        del r["total"]
        if r["discount_percent"] is not None:
            r["discount_percent"] = int(r["discount_percent"])
    return jsonify(total=total, page=page, pages=-(-total // PAGE_SIZE), games=rows)


@browse_bp.get("/browse/filters")
def filters():
    """what the filter menus should offer, with how many games each has"""
    genres = {}
    for r in query("SELECT genre FROM games WHERE genre IS NOT NULL"):
        for name in r["genre"].split(", "):
            genres[name] = genres.get(name, 0) + 1
    return jsonify(
        genres=[{"name": n, "games": c} for n, c in sorted(genres.items(), key=lambda x: (-x[1], x[0]))],
        tags=query("""SELECT t.name, COUNT(*) AS games FROM tags t
                      JOIN game_tags gt ON gt.tag_id = t.tag_id
                      GROUP BY t.tag_id, t.name ORDER BY games DESC, t.name LIMIT 30"""),
        store_types=query("""SELECT p.platform_type AS name, COUNT(DISTINCT l.game_id) AS games
                             FROM listings l JOIN platforms p ON p.platform_id = l.platform_id
                             WHERE l.current_price IS NOT NULL
                             GROUP BY p.platform_type ORDER BY games DESC"""),
    )


# ----------------------------
# SUGGESTIONS + ADDING FROM STEAM
# ----------------------------

# steam's search mixes these in with the games
NOT_A_GAME = re.compile(
    r"\b(soundtrack|ost|dlc|artbook|art book|upgrade|season pass|demo|playtest|pack|expansion)\b",
    re.I)

_steam_cache = {}  # search text -> (when, results), so typing doesn't hammer steam


def steam_search(text):
    hit = _steam_cache.get(text)
    if hit and time.time() - hit[0] < 600:
        return hit[1]
    try:
        r = requests.get("https://store.steampowered.com/api/storesearch/",
                         params={"term": text, "cc": "us", "l": "en"}, timeout=3)
        r.raise_for_status()
        items = [{
            "steam_appid": i["id"], "title": i["name"], "image": i.get("tiny_image"),
            "price": i["price"]["final"] / 100 if i.get("price") else None,
        } for i in r.json().get("items", []) if i.get("type") == "app" and not NOT_A_GAME.search(i["name"])]
    except (requests.RequestException, ValueError, KeyError):
        return []  # steam being slow shouldn't break our own search
    if len(_steam_cache) > 500:
        _steam_cache.clear()
    _steam_cache[text] = (time.time(), items)
    return items


def rank(typed, title):
    """0 = title starts with it (not counting "the"), 1 = a word starts
    with it or it's the initials, 2 = anything else"""
    title = normalize_title(title)
    title = title[4:] if title.startswith("the ") and not typed.startswith("the") else title
    return 0 if title.startswith(typed) else 1 if f" {typed}" in title or is_initials(typed, title) else 2


@browse_bp.get("/suggest")
@jwt_required()
def suggest():
    """closest games for the search dropdown: ours first, then steam's.
    with only a couple of letters typed, letters in the middle of a word
    don't count ("el" shouldn't suggest Dead CELls)"""
    text = request.args.get("q", "").strip()[:80]
    typed = normalize_title(text)
    if len(typed) < 2:
        return jsonify(games=[])

    ours = closest_games(typed, 12)
    prices = {}
    if ours:
        for p in query("SELECT game_id, current_price, discount_percent FROM current_best_prices "
                       "WHERE game_id IN %s", ([g.game_id for g in ours],)):
            prices[p["game_id"]] = p
    results = [{
        "game_id": g.game_id, "title": g.title, "year": g.release_year,
        "image": g.banner_url or g.icon_url,
        "price": prices.get(g.game_id, {}).get("current_price"),
        "discount_percent": int(prices.get(g.game_id, {}).get("discount_percent") or 0),
    } for g in ours]

    steam = steam_search(text.lower())
    if steam:
        known = {r["external_id"] for r in query(
            "SELECT gs.external_id FROM game_sources gs JOIN platforms p ON p.platform_id = gs.platform_id "
            "WHERE p.name = 'Steam' AND gs.external_id IN %s", ([str(s["steam_appid"]) for s in steam],))}
        titles = {normalize_title(r["title"]) for r in results}
        results += [s for s in steam
                    if str(s["steam_appid"]) not in known and normalize_title(s["title"]) not in titles]

    # stable sort, so steam's popularity order stays. close spellings only
    # show up when nothing matches properly
    results.sort(key=lambda r: rank(typed, r["title"]))
    good = [r for r in results if rank(typed, r["title"]) < 2]
    results = good or [r for r in results if "game_id" in r]
    return jsonify(games=results[:8])


@browse_bp.post("/games/import")
@jwt_required()
def import_from_steam():
    """adds a steam game to our catalogue (or finds it if it's already
    there) so you can open and track it"""
    appid = (request.get_json(silent=True) or {}).get("steam_appid")
    if isinstance(appid, bool) or not isinstance(appid, int) or appid <= 0:
        return jsonify(error="steam_appid is required"), 400

    have = query(
        "SELECT gs.game_id FROM game_sources gs JOIN platforms p ON p.platform_id = gs.platform_id "
        "WHERE p.name = 'Steam' AND gs.external_id = %s", (str(appid),), one=True)
    if have:
        return jsonify(game_id=have["game_id"])

    try:
        data = get_app_details(appid)
    except (requests.RequestException, ValueError, KeyError, TypeError):
        return jsonify(error="Steam didn't answer, try again in a minute"), 502
    if data is None or data.get("type") != "game":
        return jsonify(error="That isn't a full game on Steam (it might be DLC or a soundtrack)"), 400
    if ADULT_ONLY in (data.get("content_descriptors") or {}).get("ids", []):
        return jsonify(error="We don't list adult-only games"), 400

    return jsonify(game_id=save_steam_game(db.engine.raw_connection(), appid, data)), 201


def save_steam_game(conn, appid, data):
    """saves one steam game + its price. the named lock stops two people
    adding the same game at the same moment from making it twice"""
    lock = f"steam-{appid}"
    cur = conn.cursor()
    try:
        cur.execute("SELECT GET_LOCK(%s, 15)", (lock,))
        platform_id = get_or_create_platform(cur, "Steam")
        game_id = find_or_create_game(cur, map_app_to_game_row(appid, data), platform_id)
        listing_id = upsert_listing(cur, game_id, platform_id)
        conn.commit()
        price = map_app_to_price(data)
        if price is not None:
            cur.callproc("record_price_check", (listing_id, price, map_app_to_regular_price(data)))
            conn.commit()
        return game_id
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.execute("SELECT RELEASE_LOCK(%s)", (lock,))
        conn.close()
