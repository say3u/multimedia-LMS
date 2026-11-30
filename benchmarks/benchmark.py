"""
benchmarks/benchmark.py

experiments for the evaluation section of the report. makes its OWN
database (gamebuddy_bench) full of generated data, so it never touches
the real one, and deletes it at the end.

    pip install matplotlib
    python benchmarks/benchmark.py            # 1 million price rows, ~10 minutes
    python benchmarks/benchmark.py --quick    # small, to check that it runs

questions:
  1. what do indexes do for each kind of query we run?
  2. how does that change as the data grows?
  3. what did normalizing cost / save? (vs one big flat table)
  4. do price checks stay correct when many run at once? (vs no transaction)

every query runs once to warm up, then 9 times, and we keep the median.
results go to benchmarks/results/ (csv, charts, environment.txt).
"""

import argparse
import csv
import os
import platform
import random
import statistics
import sys
import threading
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

import pymysql  # noqa: E402

from db_config import connection_settings  # noqa: E402
from init_db import statements  # noqa: E402

DB = "gamebuddy_bench"
OUT = os.path.join(ROOT, "benchmarks", "results")
RUNS = 9
random.seed(514)  # same data every time


def connect(db=DB, autocommit=True):
    s = connection_settings()
    if s["host"] not in ("localhost", "127.0.0.1"):
        sys.exit("this only runs against a local database, take DATABASE_URL out of .env first")
    s["database"] = db
    # utc, so generated times can't land in the hour clocks skip in march
    return pymysql.connect(**s, autocommit=autocommit, init_command="SET time_zone = '+00:00'")


def timed(cur, sql, params=()):
    """median milliseconds over RUNS, after one warm-up"""
    times = []
    for i in range(RUNS + 1):
        start = time.perf_counter()
        cur.execute(sql, params)
        rows = cur.fetchall()
        if i:
            times.append((time.perf_counter() - start) * 1000)
    return statistics.median(times), len(rows)


def looked_at(cur, sql, params=()):
    """mysql's own estimate of how many rows it has to look at"""
    cur.execute("EXPLAIN " + sql, params)
    cols = [d[0] for d in cur.description]
    return sum(dict(zip(cols, r))["rows"] or 0 for r in cur.fetchall())


# ----------------------------
# GENERATED DATA
# ----------------------------

WORDS = ("dragon hollow star shadow iron night crystal ember forest knight storm ghost neon pixel void echo "
         "frost blade ancient lost rising forgotten silent crimson golden last eternal broken wild deep").split()


def insert(cur, table, cols, rows, size=5000):
    sql = f"INSERT INTO {table} ({cols}) VALUES ({', '.join(['%s'] * (cols.count(',') + 1))})"
    batch = []
    for row in rows:
        batch.append(row)
        if len(batch) == size:
            cur.executemany(sql, batch)
            batch = []
    if batch:
        cur.executemany(sql, batch)


def build(games, users, prices, events):
    conn = connect(db=None)
    cur = conn.cursor()
    cur.execute(f"DROP DATABASE IF EXISTS {DB}")
    cur.execute(f"CREATE DATABASE {DB}")
    conn.select_db(DB)
    for stmt in statements(open(os.path.join(ROOT, "schema.sql"), encoding="utf-8").read()):
        cur.execute(stmt)
    conn.autocommit(False)

    stores = ["Steam", "GOG", "Epic Games Store"]
    insert(cur, "platforms", "name", [(s,) for s in stores])

    def title(i):
        return f"{random.choice(WORDS)} {random.choice(WORDS)} {random.choice(WORDS)} {i}"
    titles = [title(i) for i in range(games)]
    insert(cur, "games", "title, match_title, developer, genre, synopsis",
           ((t, t, f"Studio {i % 400}", "Action, RPG", "A game about things. " * 12) for i, t in enumerate(titles)))
    insert(cur, "users", "username, email, password_hash",
           ((f"user{i}", f"user{i}@bench.local", "x") for i in range(users)))
    insert(cur, "listings", "game_id, platform_id, current_price, regular_price",
           ((g, p, round(random.uniform(3, 60), 2), 59.99) for g in range(1, games + 1) for p in (1, 2, 3)))
    n_listings = games * 3
    insert(cur, "price_history", "listing_id, price, recorded_at",
           ((random.randint(1, n_listings), round(random.uniform(3, 60), 2),
             f"2025-{random.randint(1, 12):02d}-{random.randint(1, 28):02d} {random.randint(0, 23):02d}:00:00")
            for _ in range(prices)))
    insert(cur, "follows", "follower_id, followee_id",
           {(u, f) for u in range(1, users + 1) for f in random.sample(range(1, users + 1), 12) if u != f})
    kinds = ["wishlisted", "bought", "started", "finished", "reviewed"]
    insert(cur, "activity_events", "user_id, event_type, game_id, created_at",
           ((random.randint(1, users), random.choice(kinds), random.randint(1, games),
             f"2025-{random.randint(1, 12):02d}-{random.randint(1, 28):02d} 12:00:00") for _ in range(events)))
    conn.commit()
    conn.autocommit(True)

    # the baseline: the same rows with only a primary key
    for table, pk in (("games", "game_id"), ("listings", "listing_id"),
                      ("price_history", "history_id"), ("activity_events", "event_id")):
        cur.execute(f"CREATE TABLE {table}_noidx AS SELECT * FROM {table}")
        cur.execute(f"ALTER TABLE {table}_noidx ADD PRIMARY KEY ({pk})")
    # not in schema.sql, the app uses LIKE -- here to see if it'd be worth it
    cur.execute("ALTER TABLE games ADD FULLTEXT INDEX ft_title (match_title)")
    cur.execute("ANALYZE TABLE games, listings, price_history, activity_events, follows, games_noidx, "
                "listings_noidx, price_history_noidx, activity_events_noidx")
    cur.fetchall()
    return conn


# ----------------------------
# 1 + 2: INDEXES, AND HOW THEY SCALE
# ----------------------------

HISTORY = """SELECT ph.recorded_at, ph.price FROM {l} l JOIN {h} ph ON ph.listing_id = l.listing_id
             WHERE l.game_id = %s ORDER BY ph.recorded_at"""
BEST = "SELECT MIN(current_price) FROM {l} WHERE game_id = %s"
FEED = """SELECT e.event_id, e.user_id, e.event_type, e.game_id FROM follows f
          JOIN {e} e ON e.user_id = f.followee_id
          WHERE f.follower_id = %s ORDER BY e.event_id DESC LIMIT 30"""
EXACT = "SELECT game_id FROM {g} WHERE match_title = %s"


def index_tests(cur, some_title):
    """(name, baseline sql, our sql, params for each)"""
    no = dict(l="listings_noidx", h="price_history_noidx", e="activity_events_noidx", g="games_noidx")
    yes = dict(l="listings", h="price_history", e="activity_events", g="games")
    return [
        ("Find a game by exact title", EXACT.format(**no), EXACT.format(**yes), (some_title,), (some_title,)),
        ("Search inside titles (LIKE vs full-text)",
         "SELECT game_id FROM games_noidx WHERE match_title LIKE %s LIMIT 20",
         "SELECT game_id FROM games WHERE MATCH(match_title) AGAINST (%s IN BOOLEAN MODE) LIMIT 20",
         ("%crimson knight%",), ('"crimson knight"',)),
        ("Best price for one game", BEST.format(**no), BEST.format(**yes), (500,), (500,)),
        ("Price history for one game", HISTORY.format(**no), HISTORY.format(**yes), (500,), (500,)),
        ("Friends feed", FEED.format(**no), FEED.format(**yes), (7,), (7,)),
    ]


def run_indexes(cur):
    cur.execute("SELECT match_title FROM games WHERE game_id = 700")
    rows = []
    for name, base, ours, p1, p2 in index_tests(cur, cur.fetchone()[0]):
        slow, n1 = timed(cur, base, p1)
        fast, n2 = timed(cur, ours, p2)
        rows.append(dict(query=name, no_index_ms=round(slow, 3), index_ms=round(fast, 3),
                         times_faster=round(slow / fast, 1), no_index_rows=looked_at(cur, base, p1),
                         index_rows=looked_at(cur, ours, p2), results_no_index=n1, results_index=n2))
        print(f"  {name}: {slow:.2f} ms -> {fast:.2f} ms")
    return rows


# ----------------------------
# 3: NORMALIZED VS ONE FLAT TABLE
# ----------------------------

def run_normalization(conn):
    cur = conn.cursor()
    cur.execute("""CREATE TABLE flat_prices AS
        SELECT ph.history_id, g.game_id, g.title, g.developer, g.genre, p.name AS store, ph.price, ph.recorded_at
        FROM price_history ph JOIN listings l ON l.listing_id = ph.listing_id
        JOIN games g ON g.game_id = l.game_id JOIN platforms p ON p.platform_id = l.platform_id""")
    cur.execute("ALTER TABLE flat_prices ADD PRIMARY KEY (history_id), ADD INDEX (game_id, recorded_at)")
    cur.execute("ANALYZE TABLE flat_prices")
    cur.fetchall()

    def mb(*tables):
        cur.execute("SELECT SUM(data_length + index_length) / 1048576 FROM information_schema.tables "
                    "WHERE table_schema = %s AND table_name IN %s", (DB, tables))
        return round(float(cur.fetchone()[0]), 1)

    # renaming a game: one row for us, every price row it has in the flat table
    def rename(sql):
        times = []
        for i in range(RUNS):
            start = time.perf_counter()
            n = cur.execute(sql, (f"renamed {i}",))
            times.append((time.perf_counter() - start) * 1000)
        return statistics.median(times), n
    ours, n_ours = rename("UPDATE games SET title = %s WHERE game_id = 500")
    flat, n_flat = rename("UPDATE flat_prices SET title = %s WHERE game_id = 500")
    read_ours, _ = timed(cur, """SELECT g.title, p.name, ph.price, ph.recorded_at FROM games g
        JOIN listings l ON l.game_id = g.game_id JOIN platforms p ON p.platform_id = l.platform_id
        JOIN price_history ph ON ph.listing_id = l.listing_id WHERE g.game_id = 500 ORDER BY ph.recorded_at""")
    read_flat, _ = timed(cur, "SELECT title, store, price, recorded_at FROM flat_prices WHERE game_id = 500 ORDER BY recorded_at")
    return [
        dict(measure="storage (MB)", normalized=mb("price_history", "listings", "platforms"), flat=mb("flat_prices")),
        dict(measure="rows changed to rename a game", normalized=n_ours, flat=n_flat),
        dict(measure="rename a game (ms)", normalized=round(ours, 2), flat=round(flat, 2)),
        dict(measure="read a game's price history (ms)", normalized=round(read_ours, 2), flat=round(read_flat, 2)),
    ]


# ----------------------------
# 4: MANY PRICE CHECKS AT ONCE
# ----------------------------

def run_concurrency(threads, checks):
    """threads x checks price checks on ONE listing, all at the same price
    under one user's target. exactly 1 alert should come out, and the
    listing's price should match the newest history row"""
    conn = connect()
    cur = conn.cursor()
    out = []

    def naive(c, price):
        # the same steps in app code: no transaction, no lock
        c.execute("INSERT INTO price_history (listing_id, price, recorded_at) VALUES (1, %s, NOW())", (price,))
        history = c.lastrowid
        c.execute("UPDATE listings SET current_price = %s WHERE listing_id = 1", (price,))
        c.execute("SELECT user_game_id FROM user_games ug WHERE game_id = 1 AND target_price >= %s AND NOT EXISTS "
                  "(SELECT 1 FROM notifications n WHERE n.user_game_id = ug.user_game_id)", (price,))
        for (ug,) in c.fetchall():
            c.execute("INSERT INTO notifications (user_game_id, price_history_id, target_price) VALUES (%s, %s, 10)", (ug, history))

    def ours(c, price):
        c.callproc("record_price_check", (1, price, 59.99))

    for name, step in (("Separate statements", naive), ("Our transaction", ours)):
        for how in ("same", "different"):
            cur.execute("DELETE FROM notifications")
            cur.execute("DELETE FROM user_games")
            cur.execute("INSERT IGNORE INTO notification_categories (user_id, name, check_interval_minutes) VALUES (1, 'a', 60)")
            cur.execute("SELECT category_id FROM notification_categories WHERE user_id = 1")
            cur.execute("INSERT INTO user_games (user_id, game_id, category_id, target_price) VALUES (1, 1, %s, 10)", (cur.fetchone()[0],))
            cur.execute("DELETE FROM price_history WHERE listing_id = 1")
            cur.execute("UPDATE listings SET current_price = 59.99 WHERE listing_id = 1")
            errors, gate = [], threading.Barrier(threads)

            def worker(n):
                c = connect()
                k = c.cursor()
                gate.wait()
                for i in range(checks):
                    try:
                        step(k, 9.99 if how == "same" else round(20 + n + i / 100, 2))
                    except pymysql.MySQLError as e:
                        errors.append(e.args[0])
                c.close()

            pool = [threading.Thread(target=worker, args=(n,)) for n in range(threads)]
            start = time.perf_counter()
            [t.start() for t in pool]
            [t.join() for t in pool]
            secs = time.perf_counter() - start
            cur.execute("SELECT COUNT(*) FROM price_history WHERE listing_id = 1")
            saved = cur.fetchone()[0]
            if how == "same":
                cur.execute("SELECT COUNT(*) FROM notifications")
                out.append(dict(method=name, test="same price: alerts sent (should be 1)", threads=threads,
                                price_checks=threads * checks, saved=saved, errors=len(errors),
                                result=cur.fetchone()[0], checks_per_second=round(saved / secs)))
            else:
                cur.execute("SELECT (SELECT current_price FROM listings WHERE listing_id = 1) <> "
                            "(SELECT price FROM price_history WHERE listing_id = 1 ORDER BY history_id DESC LIMIT 1)")
                out.append(dict(method=name, test="different prices: current price wrong (should be 0)", threads=threads,
                                price_checks=threads * checks, saved=saved, errors=len(errors),
                                result=cur.fetchone()[0], checks_per_second=round(saved / secs)))
    conn.close()
    return out


def repeat_concurrency(times, threads, checks):
    """one run could be lucky, so add up several"""
    total = {}
    for _ in range(times):
        for r in run_concurrency(threads, checks):
            key = (r["method"], r["test"])
            if key not in total:
                total[key] = dict(r, runs=0, wrong_runs=0, worst=0, speeds=[])
            t = total[key]
            good = 1 if r["test"].startswith("same") else 0
            t["runs"] += 1
            t["wrong_runs"] += r["result"] != good
            t["worst"] = max(t["worst"], r["result"])
            t["speeds"].append(r["checks_per_second"])
            t["errors"] += r["errors"] if t["runs"] > 1 else 0
    rows = []
    for t in total.values():
        rows.append(dict(method=t["method"], test=t["test"], threads=t["threads"], price_checks_per_run=t["price_checks"],
                         runs=t["runs"], wrong_runs=t["wrong_runs"], worst_result=t["worst"], errors=t["errors"],
                         checks_per_second=round(statistics.median(t["speeds"]))))
        print("  ", rows[-1])
    return rows


# ----------------------------
# OUTPUT
# ----------------------------

def save(name, rows):
    with open(os.path.join(OUT, name + ".csv"), "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)


INK, SOFT, GRID = "#1f2321", "#5f6864", "#e3e7e5"
BASE, OURS = "#eb6834", "#2a78d6"


def charts(index_rows, scale_rows):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    plt.rcParams.update({"font.family": "sans-serif", "text.color": INK, "axes.labelcolor": SOFT,
                         "xtick.color": SOFT, "ytick.color": INK, "axes.edgecolor": GRID})

    def label(v):
        return f"{v:,.0f} ms" if v >= 100 else f"{v:.1f} ms" if v >= 1 else f"{v:.2f} ms"

    fig, ax = plt.subplots(figsize=(9, 4.8))
    for i, r in enumerate(index_rows):
        for off, key, color in ((-0.18, "no_index_ms", BASE), (0.18, "index_ms", OURS)):
            ax.barh(i + off, r[key], height=0.32, color=color)
            ax.text(r[key] * 1.1, i + off, label(r[key]), va="center", fontsize=9, color=INK)
    ax.set_yticks(range(len(index_rows)), [r["query"] for r in index_rows])
    ax.invert_yaxis()
    ax.set_xscale("log")
    ax.set_xlim(min(r["index_ms"] for r in index_rows) / 2, max(r["no_index_ms"] for r in index_rows) * 5)
    ax.set_xlabel("median query time, log scale (lower is better)")
    ax.set_title("Query time with and without indexes", loc="left", fontweight="bold")
    ax.legend([plt.Rectangle((0, 0), 1, 1, color=BASE), plt.Rectangle((0, 0), 1, 1, color=OURS)],
              ["Primary key only", "With our indexes"], frameon=False, loc="upper center", bbox_to_anchor=(0.4, -0.14), ncol=2)
    ax.grid(axis="x", color=GRID)
    ax.set_axisbelow(True)
    ax.spines[["top", "right", "left"]].set_visible(False)
    fig.savefig(os.path.join(OUT, "indexes.png"), dpi=200, bbox_inches="tight")

    fig, ax = plt.subplots(figsize=(8, 4.6))
    x = [r["price_rows"] for r in scale_rows]
    for key, color, text in (("no_index_ms", BASE, "Primary key only"), ("index_ms", OURS, "With our indexes")):
        y = [r[key] for r in scale_rows]
        ax.plot(x, y, color=color, linewidth=2, marker="o", markersize=8, label=text)
        ax.annotate(label(y[-1]), (x[-1], y[-1]), xytext=(9, 0), textcoords="offset points", va="center", color=INK)
    ax.set_xscale("log")
    ax.set_yscale("log")
    ax.set_xticks(x, [f"{v:,}" for v in x])
    ax.minorticks_off()
    ax.margins(x=0.14, y=0.15)
    ax.set_xlabel("rows in price_history (log scale)")
    ax.set_ylabel("median ms, log scale (lower is better)")
    ax.set_title("Reading one game's price history as the data grows", loc="left", fontweight="bold")
    ax.legend(frameon=False, loc="upper left")
    ax.grid(color=GRID)
    ax.set_axisbelow(True)
    ax.spines[["top", "right"]].set_visible(False)
    fig.savefig(os.path.join(OUT, "scaling.png"), dpi=200, bbox_inches="tight")


def drop():
    cur = connect(db=None).cursor()
    cur.execute("SELECT id FROM information_schema.processlist WHERE db = %s", (DB,))
    for (pid,) in cur.fetchall():
        cur.execute("KILL %s", (pid,))
    cur.execute(f"DROP DATABASE IF EXISTS {DB}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--quick", action="store_true")
    ap.add_argument("--keep", action="store_true", help="don't delete the benchmark database afterwards")
    args = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    sizes = [(1000, 200, 2000, 2000), (2000, 400, 10000, 10000)] if args.quick else \
        [(2000, 1000, 10_000, 10_000), (5000, 4000, 100_000, 100_000), (10_000, 10_000, 1_000_000, 1_000_000)]

    scale, conn = [], None
    try:
        for games, users, prices, events in sizes:
            print(f"building {games:,} games, {users:,} users, {prices:,} prices, {events:,} events...", flush=True)
            start = time.time()
            conn = build(games, users, prices, events)
            print(f"  built in {time.time() - start:.0f}s", flush=True)
            rows = run_indexes(conn.cursor())
            hist = next(r for r in rows if r["query"].startswith("Price history"))
            scale.append(dict(price_rows=prices, no_index_ms=hist["no_index_ms"], index_ms=hist["index_ms"]))
            if (games, users, prices, events) != sizes[-1]:
                conn.close()
        save("indexes", rows)
        save("scaling", scale)
        print("normalized vs flat...", flush=True)
        norm = run_normalization(conn)
        save("normalization", norm)
        for r in norm:
            print("  ", r)
        print("concurrent price checks...", flush=True)
        save("concurrency", repeat_concurrency(2 if args.quick else 10, 8, 25))
        charts(rows, scale)
        cur = conn.cursor()
        cur.execute("SELECT VERSION(), @@innodb_buffer_pool_size / 1048576")
        version, pool = cur.fetchone()
        with open(os.path.join(OUT, "environment.txt"), "w", encoding="utf-8") as f:
            f.write(f"MySQL {version}, buffer pool {pool:.0f} MB\n{platform.platform()}\n{platform.processor()}\n"
                    f"Python {platform.python_version()}\nbiggest dataset (games, users, prices, events): {sizes[-1]}\n"
                    f"median of {RUNS} runs after 1 warm-up, random seed 514\n{time.strftime('%Y-%m-%d')}\n")
    except Exception:
        # let go of any locks first, or the DROP below waits forever
        import traceback
        traceback.print_exc()
        drop()
        raise SystemExit(1)
    finally:
        if conn:
            conn.close()
        if not args.keep:
            drop()
    print("done, see benchmarks/results/")


if __name__ == "__main__":
    main()
