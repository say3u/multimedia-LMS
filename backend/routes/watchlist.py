"""
backend/routes/watchlist.py

the price tracking side of the app: wishlist ("watchlist"), search,
alerts, and the user's notification categories. ported from brandon's
app.py into harish's app so it runs behind the same login -- the SQL is
the same, the only real change is user_id comes from the logged-in user
instead of being hardcoded to 1.

a watchlist game is a user_games row with status 'want_to_play'.
"""

from flask import Blueprint, jsonify, request
from flask_jwt_extended import get_jwt_identity, jwt_required
from pymysql.err import IntegrityError

from game_matching import normalize_title

from ..db import execute, query

watchlist_bp = Blueprint("watchlist", __name__)

# what every new account starts with (see auth.register). check interval
# is in minutes, NULL = never auto check (muted)
DEFAULT_CATEGORIES = [
    ("Hunting hard", 60),
    ("Someday maybe", 10080),  # once a week
    ("Muted", None),
]


STORE_TYPES = ("pc", "console", "vr", "mobile", "mods")  # platforms.platform_type

# same columns as the current_best_prices view, but only counting one
# kind of store. ROW_NUMBER() picks the cheapest listing per game (ties
# broken by store name so it's always the same one)
BEST_PRICE_BY_TYPE_SQL = """(
    SELECT * FROM (
        SELECT
            l.game_id,
            l.current_price,
            l.regular_price,
            CASE WHEN l.regular_price > 0
                 THEN ROUND((l.regular_price - l.current_price) / l.regular_price * 100)
            END AS discount_percent,
            p.name AS platform_name,
            l.last_checked_at,
            ROW_NUMBER() OVER (PARTITION BY l.game_id
                               ORDER BY l.current_price, p.name) AS rn
        FROM listings l
        JOIN platforms p ON p.platform_id = l.platform_id
        WHERE l.current_price IS NOT NULL
          AND p.platform_type = %s
    ) ranked
    WHERE rn = 1
)"""


def current_user_id():
    return int(get_jwt_identity())


def ensure_default_categories(user_id):
    """gives the user the default categories if they don't have any yet.
    INSERT IGNORE + the (user_id, name) unique key make this safe to call
    more than once"""
    execute(
        """
        INSERT IGNORE INTO notification_categories (user_id, name, check_interval_minutes)
        SELECT %s, defaults.name, defaults.minutes
        FROM (SELECT %s AS name, %s AS minutes UNION ALL SELECT %s, %s UNION ALL SELECT %s, %s) defaults
        WHERE NOT EXISTS (SELECT 1 FROM notification_categories WHERE user_id = %s)
        """,
        (user_id, *(value for category in DEFAULT_CATEGORIES for value in category), user_id),
    )


def default_category_id(user_id):
    ensure_default_categories(user_id)
    row = query(
        "SELECT category_id FROM notification_categories "
        "WHERE user_id = %s ORDER BY category_id LIMIT 1",
        (user_id,), one=True,
    )
    return row["category_id"]


def check_prices(target_price, min_price):
    """price alert limits: both optional, both >= 0, and min can't be
    above target (the schema has a CHECK for that too, this just gives a
    nicer error). returns an error message or None"""
    for name, value in (("target_price", target_price), ("min_price", min_price)):
        if value is not None and (isinstance(value, bool) or not isinstance(value, (int, float)) or value < 0):
            return f"{name} must be a number >= 0"
    if min_price is not None and target_price is not None and min_price > target_price:
        return "min_price can't be higher than target_price"
    return None


def category_belongs_to(category_id, user_id):
    return query(
        "SELECT 1 FROM notification_categories WHERE category_id = %s AND user_id = %s",
        (category_id, user_id), one=True,
    ) is not None


# ----------------------------
# CATEGORIES
# ----------------------------

@watchlist_bp.get("/categories")
@jwt_required()
def get_categories():
    user_id = current_user_id()
    ensure_default_categories(user_id)
    return jsonify(categories=query(
        """
        SELECT category_id, name, check_interval_minutes
        FROM notification_categories
        WHERE user_id = %s
        ORDER BY category_id
        """,
        (user_id,),
    ))


def category_fields():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return None, "Provide a category name and check interval"
    name = data.get("name")
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 50:
        return None, "Category name must be between 1 and 50 characters"
    interval = data.get("check_interval_minutes")
    if "check_interval_minutes" not in data or (
        interval is not None and (type(interval) is not int or not 60 <= interval <= 10080)
    ):
        return None, "Check interval must be 60 to 10,080 minutes, or muted"
    return (name.strip(), interval), None


@watchlist_bp.post("/categories")
@jwt_required()
def create_category():
    fields, error = category_fields()
    if error:
        return jsonify(error=error), 400
    user_id = current_user_id()
    ensure_default_categories(user_id)
    name, interval = fields
    try:
        _, category_id = execute(
            "INSERT INTO notification_categories (user_id, name, check_interval_minutes) "
            "VALUES (%s, %s, %s)", (user_id, name, interval),
        )
    except IntegrityError as exc:
        if exc.args[0] != 1062:
            raise
        return jsonify(error="A category with that name already exists"), 409
    return jsonify(category_id=category_id, name=name, check_interval_minutes=interval), 201


@watchlist_bp.put("/categories/<int:category_id>")
@jwt_required()
def update_category(category_id):
    user_id = current_user_id()
    if not category_belongs_to(category_id, user_id):
        return jsonify(error="Category not found"), 404
    fields, error = category_fields()
    if error:
        return jsonify(error=error), 400
    name, interval = fields
    try:
        execute(
            "UPDATE notification_categories SET name = %s, check_interval_minutes = %s "
            "WHERE category_id = %s AND user_id = %s",
            (name, interval, category_id, user_id),
        )
    except IntegrityError as exc:
        if exc.args[0] != 1062:
            raise
        return jsonify(error="A category with that name already exists"), 409
    return jsonify(category_id=category_id, name=name, check_interval_minutes=interval)


@watchlist_bp.delete("/categories/<int:category_id>")
@jwt_required()
def delete_category(category_id):
    user_id = current_user_id()
    deleted, _ = execute(
        """
        DELETE nc FROM notification_categories nc
        JOIN notification_categories other
            ON other.user_id = nc.user_id AND other.category_id <> nc.category_id
        LEFT JOIN user_games ug ON ug.category_id = nc.category_id
        WHERE nc.category_id = %s AND nc.user_id = %s AND ug.user_game_id IS NULL
        """,
        (category_id, user_id),
    )
    if deleted:
        return "", 204
    if not category_belongs_to(category_id, user_id):
        return jsonify(error="Category not found"), 404
    if query("SELECT 1 FROM user_games WHERE category_id = %s LIMIT 1", (category_id,), one=True):
        return jsonify(error="Move games to another category before deleting this one"), 409
    return jsonify(error="Keep at least one notification category"), 409


# ----------------------------
# WATCHLIST
# ----------------------------

@watchlist_bp.get("/watchlist")
@jwt_required()
def get_watchlist():
    # ?store_type=pc -> best price only counts pc stores, so a $4.99
    # iphone sale doesn't show up as the deal for someone on pc
    store_type = request.args.get("store_type")
    if store_type is not None and store_type not in STORE_TYPES:
        return jsonify({"error": f"store_type must be one of: {', '.join(STORE_TYPES)}"}), 400
    best_join, params = (BEST_PRICE_BY_TYPE_SQL, [store_type]) if store_type else ("current_best_prices", [])

    rows = query(
        f"""
        SELECT
            ug.user_game_id,
            g.game_id,
            g.title,
            nc.category_id,
            nc.name AS category_name,
            nc.check_interval_minutes,
            ug.target_price,
            ug.min_price,
            ug.notify_enabled,
            ug.added_at,
            cbp.current_price AS best_price,
            cbp.regular_price,
            cbp.discount_percent,
            cbp.platform_name AS store,
            cbp.last_checked_at
        FROM user_games ug
        JOIN games g
            ON g.game_id = ug.game_id
        LEFT JOIN notification_categories nc
            ON nc.category_id = ug.category_id
        LEFT JOIN {best_join} cbp
            ON cbp.game_id = ug.game_id
        WHERE ug.user_id = %s
          AND ug.status = 'want_to_play'
        ORDER BY g.title
        """,
        (*params, current_user_id()),
    )

    # the view can give a game twice if two stores tie for cheapest,
    # so keep the first row per game
    games = {}
    for row in rows:
        if row["game_id"] in games:
            continue
        games[row["game_id"]] = {
            "game_id": row["game_id"],
            "title": row["title"],
            "category": {
                "category_id": row["category_id"],
                "name": row["category_name"],
                "check_interval_minutes": row["check_interval_minutes"],
            },
            "target_price": row["target_price"],
            "min_price": row["min_price"],
            "notify_enabled": bool(row["notify_enabled"]),
            "notify": bool(row["notify_enabled"]),
            "best_price": row["best_price"],
            "regular_price": row["regular_price"],
            "discount_percent": row["discount_percent"],
            "store": row["store"],
            "last_checked_at": row["last_checked_at"],
            "added_at": row["added_at"],
        }

    return jsonify({
        "total": len(games),
        "stores": sorted({r["store"] for r in rows if r["store"] is not None}),
        "games": list(games.values()),
    })


@watchlist_bp.post("/watchlist")
@jwt_required()
def add_to_watchlist():
    user_id = current_user_id()
    data = request.get_json(silent=True) or {}

    game_id = data.get("game_id")
    category_id = data.get("category_id")
    target_price = data.get("target_price")
    min_price = data.get("min_price")
    notify_enabled = data.get("notify_enabled", True)

    if not isinstance(game_id, int):
        return jsonify({"error": "game_id is required"}), 400
    problem = check_prices(target_price, min_price)
    if problem:
        return jsonify({"error": problem}), 400

    game = query("SELECT game_id, title FROM games WHERE game_id = %s", (game_id,), one=True)
    if game is None:
        return jsonify({"error": "Game not found"}), 404

    # category is optional now -- the frontend's add button doesn't ask
    # for one, so fall back to the user's first (default) category
    if category_id is None:
        category_id = default_category_id(user_id)
    elif not category_belongs_to(category_id, user_id):
        return jsonify({"error": "Category not found"}), 404

    try:
        execute(
            """
            INSERT INTO user_games
                (user_id, game_id, category_id, target_price, min_price,
                 notify_enabled, status)
            VALUES
                (%s, %s, %s, %s, %s, %s, 'want_to_play')
            """,
            (user_id, game_id, category_id, target_price, min_price, notify_enabled),
        )
    except IntegrityError:
        return jsonify({"error": "Game is already on the watchlist"}), 409

    return jsonify({
        "message": "Game added to watchlist",
        "game_id": game_id,
        "title": game["title"],
    }), 201


@watchlist_bp.patch("/watchlist/<int:game_id>")
@jwt_required()
def update_watchlist(game_id):
    user_id = current_user_id()
    data = request.get_json(silent=True) or {}

    allowed_fields = ("category_id", "target_price", "min_price", "notify_enabled")
    if not any(field in data for field in allowed_fields):
        return jsonify({
            "error": "Provide category_id, target_price, min_price, or notify_enabled"
        }), 400

    on_list = query(
        """
        SELECT user_game_id, target_price, min_price FROM user_games
        WHERE user_id = %s AND game_id = %s AND status = 'want_to_play'
        """,
        (user_id, game_id), one=True,
    )
    if on_list is None:
        return jsonify({"error": "Game is not on the watchlist"}), 404

    # check the range using the values after this update
    problem = check_prices(
        data.get("target_price", on_list["target_price"]),
        data.get("min_price", on_list["min_price"]),
    )
    if problem:
        return jsonify({"error": problem}), 400

    if data.get("category_id") is not None and not category_belongs_to(data["category_id"], user_id):
        return jsonify({"error": "Category not found"}), 404

    # column names only ever come from allowed_fields, never from the
    # request, so building the SET list like this is safe
    updates = [f"{field} = %s" for field in allowed_fields if field in data]
    values = [data[field] for field in allowed_fields if field in data]

    execute(
        f"""
        UPDATE user_games
        SET {", ".join(updates)}
        WHERE user_id = %s AND game_id = %s AND status = 'want_to_play'
        """,
        (*values, user_id, game_id),
    )
    return jsonify({"message": "Watchlist item updated", "game_id": game_id})


@watchlist_bp.delete("/watchlist/<int:game_id>")
@jwt_required()
def remove_from_watchlist(game_id):
    removed, _ = execute(
        """
        DELETE FROM user_games
        WHERE user_id = %s AND game_id = %s AND status = 'want_to_play'
        """,
        (current_user_id(), game_id),
    )
    if removed == 0:
        return jsonify({"error": "Game is not on the watchlist"}), 404
    return "", 204


# ----------------------------
# SEARCH
# ----------------------------

@watchlist_bp.get("/search")
@jwt_required()
def search_games():
    """search by title, optionally filtered by tag (?tag=mod) and/or
    store type (?store_type=mobile). with a filter you can leave q out,
    e.g. ?tag=vr lists every vr game. store_type also limits the store
    count / best price to that kind of store"""
    text = request.args.get("q", "").strip()
    tag = (request.args.get("tag") or "").strip().lower() or None
    store_type = request.args.get("store_type") or None

    if store_type is not None and store_type not in STORE_TYPES:
        return jsonify({"error": f"store_type must be one of: {', '.join(STORE_TYPES)}"}), 400
    if len(text) < 2 and not (tag or store_type):
        return jsonify({"error": "Enter at least 2 characters"}), 400

    # Treat search text literally, including % and _ characters.
    search_text = text.replace("!", "!!").replace("%", "!%").replace("_", "!_")

    # close spellings too, same as the search suggestions
    from .games import closest_games  # here because games.py imports this file
    cleaned = normalize_title(text)
    close = [g.game_id for g in closest_games(cleaned, 20)] if cleaned else []

    results = query(
        """
        SELECT
            g.game_id,
            g.title,
            g.icon_url,
            (
                SELECT COUNT(*)
                FROM listings l
                JOIN platforms p ON p.platform_id = l.platform_id
                WHERE l.game_id = g.game_id
                  AND (%(type)s IS NULL OR p.platform_type = %(type)s)
            ) AS stores_found,
            (
                SELECT MIN(l.current_price)
                FROM listings l
                JOIN platforms p ON p.platform_id = l.platform_id
                WHERE l.game_id = g.game_id
                  AND (%(type)s IS NULL OR p.platform_type = %(type)s)
            ) AS best_price,
            (
                SELECT p.name
                FROM listings l
                JOIN platforms p
                    ON p.platform_id = l.platform_id
                WHERE l.game_id = g.game_id
                  AND l.current_price IS NOT NULL
                  AND (%(type)s IS NULL OR p.platform_type = %(type)s)
                ORDER BY l.current_price, p.name
                LIMIT 1
            ) AS best_store,
            EXISTS (
                SELECT 1
                FROM user_games ug
                WHERE ug.game_id = g.game_id
                  AND ug.user_id = %(user)s
                  AND ug.status = 'want_to_play'
            ) AS on_watchlist
        FROM games g
        WHERE (g.title LIKE %(text)s ESCAPE '!' OR g.game_id IN %(close)s)
          AND (%(tag)s IS NULL OR EXISTS (
                SELECT 1 FROM game_tags gt JOIN tags t ON t.tag_id = gt.tag_id
                WHERE gt.game_id = g.game_id AND t.name = %(tag)s))
          AND (%(type)s IS NULL OR EXISTS (
                SELECT 1 FROM listings l JOIN platforms p ON p.platform_id = l.platform_id
                WHERE l.game_id = g.game_id AND p.platform_type = %(type)s))
        ORDER BY g.title, g.game_id
        LIMIT 20
        """,
        {"user": current_user_id(), "text": f"%{search_text}%", "tag": tag, "type": store_type,
         "close": close or [0]},
    )
    # closest match first when there was something typed
    if close:
        spot = {gid: i for i, gid in enumerate(close)}
        results.sort(key=lambda g: spot.get(g["game_id"], len(close)))
    for game in results:
        game["on_watchlist"] = bool(game["on_watchlist"])
    return jsonify({"results": results})


# ----------------------------
# ALERTS
# ----------------------------

@watchlist_bp.get("/alerts")
@jwt_required()
def get_alerts():
    alerts = query(
        """
        SELECT
            n.notification_id,
            g.game_id,
            g.title,
            p.name AS store,
            ph.price,
            l.currency,
            n.target_price,
            NULL AS discount_percent,
            ph.price <= (
                SELECT MIN(earlier.price)
                FROM price_history earlier
                JOIN listings earlier_listing
                    ON earlier_listing.listing_id = earlier.listing_id
                WHERE earlier_listing.game_id = g.game_id
                  AND earlier_listing.currency = l.currency
                  AND earlier.history_id <= ph.history_id
            ) AS is_lowest_ever,
            n.triggered_at,
            n.is_read
        FROM notifications n
        JOIN user_games ug
            ON ug.user_game_id = n.user_game_id
        JOIN games g
            ON g.game_id = ug.game_id
        JOIN price_history ph
            ON ph.history_id = n.price_history_id
        JOIN listings l
            ON l.listing_id = ph.listing_id
        JOIN platforms p
            ON p.platform_id = l.platform_id
        WHERE ug.user_id = %s
        ORDER BY n.triggered_at DESC, n.notification_id DESC
        LIMIT 100
        """,
        (current_user_id(),),
    )
    for alert in alerts:
        alert["is_read"] = bool(alert["is_read"])
        alert["is_lowest_ever"] = bool(alert["is_lowest_ever"])
    return jsonify({"alerts": alerts})
