-- Game Library Tracker - Database Schema
-- CS 514 Final Project
--
-- pivoted from the original "any media" idea to just video games, plus we
-- added a price tracking layer on top (tracking what a game costs across
-- different stores/platforms over time). commented section by section so
-- it's easier to follow what each one does and why
--
-- everything uses IF NOT EXISTS / DROP IF EXISTS / OR REPLACE so you can
-- re-run this whole file in workbench without it erroring out on
-- "table already exists" halfway through

CREATE DATABASE IF NOT EXISTS game_tracker;
USE game_tracker;

-- USERS TABLE
-- pretty standard accounts table, nothing crazy here.
-- every other table that needs to know "which user" links back to this
-- one using user_id as a foreign key
CREATE TABLE IF NOT EXISTS users (
    user_id         INT AUTO_INCREMENT PRIMARY KEY,
    username        VARCHAR(50)  NOT NULL UNIQUE,
    email           VARCHAR(255) NOT NULL UNIQUE,
    password_hash   VARCHAR(255) NOT NULL,
    -- who can see your profile, wishlist, library and activity (phase 2
    -- social). public = anyone, followers = only people following you,
    -- private = just you. defaults to public so the social stuff works
    -- out of the box (team decided on public by default, nov 2026)
    profile_visibility ENUM('public','followers','private') NOT NULL DEFAULT 'public',
    created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- GAMES TABLE
-- one row = one actual game, no matter how many stores sell it. this is
-- the "one true version" we show by default. which store ids point at
-- it (steam appid, gog id, epic id) lives in game_sources further down,
-- so hades on steam + hades on gog + hades on epic is still ONE row here.
-- match_title is the title cleaned up (lowercase, no ™/®/punctuation)
-- so the import scripts can tell "Hades" and "HADES™" are the same game
CREATE TABLE IF NOT EXISTS games (
    game_id         INT AUTO_INCREMENT PRIMARY KEY,
    title           VARCHAR(255) NOT NULL,
    match_title     VARCHAR(255) NOT NULL,
    genre           VARCHAR(100),
    developer       VARCHAR(255),
    publisher       VARCHAR(255),
    release_year    SMALLINT,
    synopsis        TEXT,
    icon_url        VARCHAR(500),  -- small thumbnail, for grid/list views
    banner_url      VARCHAR(500),  -- bigger hero image, for the detail page
    -- phase 2, niche games: NULL for games the import scripts pulled in,
    -- otherwise the user who added it themselves (mods, obscure, delisted,
    -- games with no store page). only they can edit it (team decision)
    submitted_by    INT NULL,
    -- a mod points at the game it's for (skyrim mod -> skyrim). this is a
    -- foreign key back to the same table. NULL for normal games
    base_game_id    INT NULL,
    created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    KEY idx_match_title (match_title),  -- not UNIQUE, two different games can share a name
    FOREIGN KEY (submitted_by) REFERENCES users(user_id) ON DELETE SET NULL,
    FOREIGN KEY (base_game_id) REFERENCES games(game_id) ON DELETE SET NULL
) ENGINE=InnoDB;
-- note: this one table covers both a homepage grid (title, icon_url,
-- genre) AND the detail page (synopsis, developer, publisher, etc) --
-- just select fewer columns for the grid view. no need for two separate
-- tables like "games-main" and "games-profiles", that'd just mean
-- keeping the same title/description in sync in two places for no
-- reason. also didn't add a stored "category" column for stuff like
-- "on sale" or "featured" -- that kind of thing changes constantly and
-- is cheap to compute with a query against listings/price_history
-- instead of storing (and risking it going stale)

-- PLATFORMS TABLE
-- the stores a game can be bought from -- steam, playstation store, xbox,
-- epic, gog, nintendo eshop, etc. small lookup table.
-- platform_type says what KIND of store it is, so you can search stuff
-- like "only show me mobile" or "only vr stores" (meta quest store,
-- app store, nexus mods, etc) without hardcoding store names
CREATE TABLE IF NOT EXISTS platforms (
    platform_id     INT AUTO_INCREMENT PRIMARY KEY,
    name            VARCHAR(100) NOT NULL UNIQUE,
    platform_type   ENUM('pc','console','vr','mobile','mods') NOT NULL DEFAULT 'pc'
) ENGINE=InnoDB;

-- NOTIFICATION_CATEGORIES TABLE
-- this replaces the notify_level enum we had before, based on a
-- teammate's idea that's honestly a better version of it -- instead of
-- 3 fixed options (instant/digest/muted), each USER can make their own
-- categories with their own check schedule. e.g. someone could make a
-- "hunting hard" category that checks every hour, and a "someday maybe"
-- category that only checks once a week. categories belong to a user
-- (not global) since two different people probably don't want the same
-- schedule for a category with the same name
CREATE TABLE IF NOT EXISTS notification_categories (
    category_id             INT AUTO_INCREMENT PRIMARY KEY,
    user_id                 INT NOT NULL,
    name                    VARCHAR(50) NOT NULL,  -- e.g. 'hunting hard', 'someday maybe', 'muted'
    check_interval_minutes  INT,  -- how often the price-check job should look at games in this category. null = don't auto check
    created_at              TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
    UNIQUE KEY uq_user_category_name (user_id, name)
) ENGINE=InnoDB;

-- USER_GAMES TABLE -- the main join table, connects users to games
-- one user can track a ton of games, one game can be tracked by a ton of
-- users, so it's many-to-many and needs this table in between. this is
-- where we store stuff specific to THAT user + THAT game, like their
-- play status and personal notes
CREATE TABLE IF NOT EXISTS user_games (
    user_game_id    INT AUTO_INCREMENT PRIMARY KEY,
    user_id         INT NOT NULL,
    game_id         INT NOT NULL,
    -- want_to_play = on the wishlist, prices tracked
    -- backlog      = you already own it but haven't played it (phase 1.5),
    --                NOT price tracked -- only want_to_play games are
    -- playing / completed = owned too, also not tracked
    status          ENUM('want_to_play','backlog','playing','completed') NOT NULL DEFAULT 'want_to_play',
    rating          TINYINT,               -- 1-10, null until they actually rate it
    notes           TEXT,
    added_at        TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    -- WISHLIST NOTIFICATION SETTINGS
    -- user_games represents each user's wishlist item. These fields connect
    -- the item to an optional notification category, store an optional target
    -- price, and allow notifications to be turned on or off. Keeping these
    -- settings on user_games means a user can track a game without needing
    -- to create a price alert immediately.
    -- (moved these into the CREATE TABLE so schema.sql can be re-run --
    -- the old ALTER TABLE failed with "duplicate column" the 2nd time)
    category_id     INT NULL,
    target_price    DECIMAL(8,2) NULL,
    -- optional lower limit, so an alert can be "between $min and $target"
    -- instead of just "under $target" (phase 2). NULL = no lower limit
    min_price       DECIMAL(8,2) NULL,
    notify_enabled  BOOLEAN NOT NULL DEFAULT TRUE,
    -- library info for games you own (all optional): which store you
    -- have it on, what you paid, and when. the "my library" page shows
    -- these, and it's also how you'd say "I own it on epic but want it
    -- on steam" later
    owned_platform_id INT NULL,
    paid_price      DECIMAL(8,2) NULL,
    bought_at       DATE NULL,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
    FOREIGN KEY (game_id) REFERENCES games(game_id) ON DELETE CASCADE,
    CONSTRAINT fk_user_games_category FOREIGN KEY (category_id)
        REFERENCES notification_categories(category_id) ON DELETE SET NULL,
    CONSTRAINT fk_user_games_owned_platform FOREIGN KEY (owned_platform_id)
        REFERENCES platforms(platform_id) ON DELETE SET NULL,
    CHECK (paid_price IS NULL OR paid_price >= 0),
    CHECK (min_price IS NULL OR target_price IS NULL OR min_price <= target_price),
    UNIQUE KEY uq_user_game (user_id, game_id)
) ENGINE=InnoDB;

-- STATUS_HISTORY TABLE
-- user_games only remembers your CURRENT status, not what it used to be.
-- this logs every status change so we can show stuff like "you finished
-- 5 games this month" later. filled in automatically by the
-- trg_user_games_status_* triggers at the bottom, the app never writes here
CREATE TABLE IF NOT EXISTS status_history (
    history_id      INT AUTO_INCREMENT PRIMARY KEY,
    user_game_id    INT NOT NULL,
    old_status      ENUM('want_to_play','backlog','playing','completed'),
    new_status      ENUM('want_to_play','backlog','playing','completed') NOT NULL,
    changed_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_game_id) REFERENCES user_games(user_game_id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- LISTS + LIST_ITEMS
-- custom lists users can make, like "comfy couch co-op games" or w/e.
-- same many-to-many deal, list_items connects lists to games
CREATE TABLE IF NOT EXISTS lists (
    list_id         INT AUTO_INCREMENT PRIMARY KEY,
    user_id         INT NOT NULL,
    name            VARCHAR(100) NOT NULL,
    description     VARCHAR(500),
    is_public       BOOLEAN DEFAULT FALSE,
    created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS list_items (
    list_id         INT NOT NULL,
    game_id         INT NOT NULL,
    added_at        TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (list_id, game_id),
    FOREIGN KEY (list_id) REFERENCES lists(list_id) ON DELETE CASCADE,
    FOREIGN KEY (game_id) REFERENCES games(game_id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- FOLLOWS TABLE
-- the social part -- users following other users. both sides point back
-- to users, since a user follows another user
CREATE TABLE IF NOT EXISTS follows (
    follower_id     INT NOT NULL,
    followee_id     INT NOT NULL,
    created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (follower_id, followee_id),
    FOREIGN KEY (follower_id) REFERENCES users(user_id) ON DELETE CASCADE,
    FOREIGN KEY (followee_id) REFERENCES users(user_id) ON DELETE CASCADE,
    CHECK (follower_id <> followee_id)
) ENGINE=InnoDB;

-- ACTIVITY_EVENTS TABLE
-- the friends feed (phase 2 social). one row per thing someone did:
-- wishlisted a game, bought it (moved it to their library), started it,
-- finished it, reviewed it. the feed is just follows joined against
-- this, newest first. filled in by triggers (bottom of the file), so the
-- backend never has to remember to log anything.
-- the (user_id, created_at) index is what makes "latest events from the
-- people I follow" fast -- this is one of our benchmark experiments
CREATE TABLE IF NOT EXISTS activity_events (
    event_id        INT AUTO_INCREMENT PRIMARY KEY,
    user_id         INT NOT NULL,
    event_type      ENUM('wishlisted','bought','started','finished','reviewed') NOT NULL,
    game_id         INT NOT NULL,
    detail          VARCHAR(255),  -- extra info, like the rating for a review
    created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
    FOREIGN KEY (game_id) REFERENCES games(game_id) ON DELETE CASCADE,
    KEY idx_user_time (user_id, created_at)
) ENGINE=InnoDB;

-- LOANS TABLE
-- for lending a physical copy/cartridge to a friend. kept this from the
-- original idea since it's still a real thing people do with games. this
-- is one of our two transaction examples -- see the borrow_item
-- procedure at the bottom
CREATE TABLE IF NOT EXISTS loans (
    loan_id         INT AUTO_INCREMENT PRIMARY KEY,
    game_id         INT NOT NULL,
    lender_id       INT NOT NULL,
    borrower_id     INT NOT NULL,
    loaned_at       TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    due_at          DATE,
    returned_at     TIMESTAMP NULL,
    status          ENUM('active','returned','overdue') NOT NULL DEFAULT 'active',
    FOREIGN KEY (game_id) REFERENCES games(game_id) ON DELETE CASCADE,
    FOREIGN KEY (lender_id) REFERENCES users(user_id) ON DELETE CASCADE,
    FOREIGN KEY (borrower_id) REFERENCES users(user_id) ON DELETE CASCADE,
    CHECK (lender_id <> borrower_id)
) ENGINE=InnoDB;

-- REVIEWS TABLE
-- public reviews, separate from the private "notes" field in user_games
CREATE TABLE IF NOT EXISTS reviews (
    review_id       INT AUTO_INCREMENT PRIMARY KEY,
    user_id         INT NOT NULL,
    game_id         INT NOT NULL,
    rating          TINYINT NOT NULL,
    review_text     TEXT,
    created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
    FOREIGN KEY (game_id) REFERENCES games(game_id) ON DELETE CASCADE,
    UNIQUE KEY uq_user_review (user_id, game_id),
    CHECK (rating BETWEEN 1 AND 10)
) ENGINE=InnoDB;

-- TAGS + GAME_TAGS
-- labels for what kind of game something is -- 'vr', 'mobile', 'mod',
-- 'co-op', etc. this is what lets you search for the niche stuff that
-- sites like gg.deals don't really cover. a game can have a bunch of
-- tags and a tag can be on a bunch of games, so it's many-to-many --
-- same idea as lists/list_items. kept this separate from games.genre
-- since genre is just whatever text the store gives us
CREATE TABLE IF NOT EXISTS tags (
    tag_id          INT AUTO_INCREMENT PRIMARY KEY,
    name            VARCHAR(50) NOT NULL UNIQUE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS game_tags (
    game_id         INT NOT NULL,
    tag_id          INT NOT NULL,
    PRIMARY KEY (game_id, tag_id),
    FOREIGN KEY (game_id) REFERENCES games(game_id) ON DELETE CASCADE,
    FOREIGN KEY (tag_id) REFERENCES tags(tag_id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ============================================
-- NEW STUFF FOR THE PRICE TRACKING SIDE
-- ============================================


-- LISTINGS TABLE
-- one row per (game, platform) combo -- basically "this game is sold on
-- this store, and here's its price right now." this is what connects
-- games to platforms, and price_history below hangs off of this
CREATE TABLE IF NOT EXISTS listings (
    listing_id      INT AUTO_INCREMENT PRIMARY KEY,
    game_id         INT NOT NULL,
    platform_id     INT NOT NULL,
    current_price   DECIMAL(8,2),
    -- the normal non-sale price, so we can show "-20%" and an "on sale"
    -- filter. didn't store discount_percent too since it's just math on
    -- these two columns -- storing it would be a copy that could go out
    -- of sync (see discount_percent in current_best_prices instead)
    regular_price   DECIMAL(8,2),
    currency        CHAR(3) NOT NULL DEFAULT 'USD',
    listing_url     VARCHAR(500),
    last_checked_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (game_id) REFERENCES games(game_id) ON DELETE CASCADE,
    FOREIGN KEY (platform_id) REFERENCES platforms(platform_id) ON DELETE CASCADE,
    UNIQUE KEY uq_game_platform (game_id, platform_id) -- one listing per game per store
) ENGINE=InnoDB;

-- GAME_SOURCES TABLE
-- one row per store's version of a game -- its id on that store (steam
-- appid, gog product id, epic id), the title/description THAT store
-- uses, and the link. this is what fixes the duplicate games problem:
-- before, steam + gog + epic would each make their own row in games for
-- the same game, so we could never compare prices across stores.
-- now they all point at the same game_id. keeping each store's own
-- title/description here also means we don't lose anything if the
-- stores word it differently (still deciding which one to show by default)
CREATE TABLE IF NOT EXISTS game_sources (
    source_id       INT AUTO_INCREMENT PRIMARY KEY,
    game_id         INT NOT NULL,
    platform_id     INT NOT NULL,
    external_id     VARCHAR(255) NOT NULL,  -- the store's own id for the game
    store_title     VARCHAR(255),
    store_synopsis  TEXT,
    source_url      VARCHAR(500),
    last_imported_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (game_id) REFERENCES games(game_id) ON DELETE CASCADE,
    FOREIGN KEY (platform_id) REFERENCES platforms(platform_id) ON DELETE CASCADE,
    UNIQUE KEY uq_store_id (platform_id, external_id),  -- same store id never imported twice
    UNIQUE KEY uq_game_store (game_id, platform_id)      -- one source per game per store, same as listings
) ENGINE=InnoDB;

-- PRICE_HISTORY TABLE
-- every time we check a price, we log a row here instead of just
-- overwriting current_price. this is basically the whole point of the
-- pivot -- lets us actually show price trends over time, biggest drops,
-- etc instead of just a snapshot
CREATE TABLE IF NOT EXISTS price_history (
    history_id      INT AUTO_INCREMENT PRIMARY KEY,
    listing_id      INT NOT NULL,
    price           DECIMAL(8,2) NOT NULL,
    recorded_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (listing_id) REFERENCES listings(listing_id) ON DELETE CASCADE,
    -- one listing's prices in time order (the chart). see benchmarks/
    KEY idx_listing_time (listing_id, recorded_at)
) ENGINE=InnoDB;

-- When each wishlist item last checked each store. A shared listing may
-- be fetched for one watcher while another watcher is still waiting.
CREATE TABLE IF NOT EXISTS wishlist_price_checks (
    user_game_id INT NOT NULL,
    listing_id INT NOT NULL,
    last_checked_at TIMESTAMP NOT NULL,
    last_price DECIMAL(8,2),
    PRIMARY KEY (user_game_id, listing_id),
    FOREIGN KEY (user_game_id) REFERENCES user_games(user_game_id) ON DELETE CASCADE,
    FOREIGN KEY (listing_id) REFERENCES listings(listing_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE OR REPLACE VIEW wishlist_price_schedule AS
SELECT ug.user_game_id, l.listing_id, ug.target_price, ug.min_price,
       wpc.last_price, wpc.last_checked_at IS NOT NULL AS has_checked,
       UNIX_TIMESTAMP(wpc.last_checked_at) + nc.check_interval_minutes * 60 AS next_check_epoch
FROM user_games ug
JOIN notification_categories nc
    ON nc.category_id = ug.category_id AND nc.user_id = ug.user_id
JOIN listings l ON l.game_id = ug.game_id
LEFT JOIN wishlist_price_checks wpc
    ON wpc.user_game_id = ug.user_game_id AND wpc.listing_id = l.listing_id
WHERE ug.status = 'want_to_play'
  AND ug.notify_enabled = TRUE
  AND nc.check_interval_minutes > 0;

-- NOTIFICATION HISTORY
-- Wishlist settings stay in user_games. Each row here records an
-- alert generated from a specific price check.
CREATE TABLE IF NOT EXISTS notifications (
    notification_id  INT AUTO_INCREMENT PRIMARY KEY,
    user_game_id     INT NOT NULL,
    price_history_id INT NOT NULL,
    target_price     DECIMAL(8,2),
    triggered_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    is_read          BOOLEAN NOT NULL DEFAULT FALSE,

    FOREIGN KEY (user_game_id)
        REFERENCES user_games(user_game_id)
        ON DELETE CASCADE,

    FOREIGN KEY (price_history_id)
        REFERENCES price_history(history_id)
        ON DELETE CASCADE,

    UNIQUE KEY uq_notification_check (
        user_game_id,
        price_history_id
    )
) ENGINE=InnoDB;



-- PRICE_ALERTS TABLE
-- basically a wishlist entry with a target price attached -- "let me
-- know when this game drops to $X." every alert belongs to one of the
-- user's notification_categories, which is what controls how often/
-- whether they actually get pinged about it. this is our second
-- transaction example, see record_price_check below
CREATE TABLE IF NOT EXISTS price_alerts (
    alert_id        INT AUTO_INCREMENT PRIMARY KEY,
    user_id         INT NOT NULL,
    game_id         INT NOT NULL,
    category_id     INT NOT NULL,
    target_price    DECIMAL(8,2) NOT NULL,
    status          ENUM('active','triggered','cancelled') NOT NULL DEFAULT 'active',
    created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    triggered_at    TIMESTAMP NULL,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
    FOREIGN KEY (game_id) REFERENCES games(game_id) ON DELETE CASCADE,
    FOREIGN KEY (category_id) REFERENCES notification_categories(category_id) ON DELETE CASCADE
) ENGINE=InnoDB;
-- since category_id is required, the app needs to make sure every user
-- has at least one category to start with -- easiest way is to just
-- insert a couple of defaults (like "Instant" and "Muted") for a user
-- right when their account gets created, then they can add their own
-- custom ones after that

-- IMPORT_LOG TABLE
-- every time we pull from an api (game metadata OR a price check run),
-- it logs a row here. good for debugging and shows the import_tmdb-style
-- scripts actually get used for something real
CREATE TABLE IF NOT EXISTS import_log (
    import_id       INT AUTO_INCREMENT PRIMARY KEY,
    source          VARCHAR(50) NOT NULL,
    run_at          TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    items_added     INT DEFAULT 0,
    items_updated   INT DEFAULT 0,
    status          ENUM('success','partial','failed') NOT NULL,
    error_message   TEXT
) ENGINE=InnoDB;

-- ============================================
-- BORROW_ITEM STORED PROCEDURE
-- ============================================
-- transaction example #1 -- lending a physical copy to a friend. the
-- problem: what if two people try to borrow the same copy at the same
-- time? we don't want both to go through. FOR UPDATE locks the row while
-- we check, so the check + insert happens as one atomic step
DELIMITER //
DROP PROCEDURE IF EXISTS borrow_item //
CREATE PROCEDURE borrow_item (
    IN p_game_id INT,
    IN p_lender_id INT,
    IN p_borrower_id INT,
    IN p_due_at DATE
)
BEGIN
    DECLARE already_loaned INT;

    -- if anything in here errors out, undo the whole thing and pass the
    -- error back up instead of leaving the transaction half done
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;

    SELECT COUNT(*) INTO already_loaned
    FROM loans
    WHERE game_id = p_game_id AND status = 'active'
    FOR UPDATE;

    IF already_loaned > 0 THEN
        ROLLBACK;
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Item is already loaned out.';
    ELSE
        INSERT INTO loans (game_id, lender_id, borrower_id, due_at, status)
        VALUES (p_game_id, p_lender_id, p_borrower_id, p_due_at, 'active');
        COMMIT;
    END IF;
END //
DELIMITER ;

-- ============================================
-- RECORD_PRICE_CHECK STORED PROCEDURE
-- ============================================
-- transaction example #2 -- this runs every time our price-checking
-- script sees a new price for a listing. it needs to do 3 things
-- together as one unit: log the new price to price_history, update the
-- "current" price on the listing, AND check if this new price triggers
-- anybody's price alert. if we did these as separate queries instead of
-- one transaction, something could fail halfway through and leave
-- price_history and listings.current_price out of sync with each other
DELIMITER //
DROP PROCEDURE IF EXISTS record_price_check //
CREATE PROCEDURE record_price_check (
    IN p_listing_id INT,
    IN p_new_price DECIMAL(8,2),
    IN p_regular_price DECIMAL(8,2)  -- the non-sale price, can be NULL if the store doesn't say
)
BEGIN
    DECLARE v_game_id INT DEFAULT NULL;
    DECLARE v_history_id INT DEFAULT NULL;
    DECLARE v_old_price DECIMAL(8,2) DEFAULT NULL;
    DECLARE v_checked_at TIMESTAMP;
    DECLARE v_checked_epoch BIGINT;

    -- same deal as borrow_item. without this, if say the listings UPDATE
    -- failed, the price_history row would already be in there and the
    -- two tables would be out of sync -- which is the whole thing this
    -- transaction is supposed to stop from happening
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;

    -- NULL is a completed lookup with no available price.
    IF p_new_price < 0 OR p_regular_price < 0 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Prices must be non-negative.';
    END IF;

    SELECT g.game_id, l.current_price INTO v_game_id, v_old_price
    FROM games g
    JOIN listings l ON l.game_id = g.game_id
    WHERE l.listing_id = p_listing_id
     FOR UPDATE;

    IF v_game_id IS NULL THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Listing not found.';
    END IF;

    SET v_checked_at = NOW(), v_checked_epoch = UNIX_TIMESTAMP();

    IF p_new_price IS NOT NULL THEN
        INSERT INTO price_history (listing_id, price, recorded_at)
        VALUES (p_listing_id, p_new_price, v_checked_at);

        SET v_history_id = LAST_INSERT_ID();

        UPDATE listings
        SET current_price = p_new_price,
            regular_price = p_regular_price,
            last_checked_at = v_checked_at
        WHERE listing_id = p_listing_id;

        -- Compare against this watcher's previous observation for a
        -- no-target alert. Faster watchers may already know this price.
        INSERT INTO notifications (user_game_id, price_history_id, target_price)
        SELECT due.user_game_id, v_history_id, due.target_price
        FROM wishlist_price_schedule due
        LEFT JOIN notifications previous
            ON previous.user_game_id = due.user_game_id
            AND previous.target_price = due.target_price
        LEFT JOIN price_history previous_price
            ON previous_price.history_id = previous.price_history_id
        WHERE due.listing_id = p_listing_id
          AND (due.next_check_epoch IS NULL OR due.next_check_epoch <= v_checked_epoch)
          AND (p_new_price <= due.target_price OR
               (due.target_price IS NULL AND p_new_price <
                   CASE WHEN due.has_checked THEN due.last_price ELSE v_old_price END))
          AND (due.min_price IS NULL OR p_new_price >= due.min_price)
        GROUP BY due.user_game_id, due.target_price
        HAVING MIN(previous_price.price) IS NULL
            OR p_new_price < MIN(previous_price.price)
        ORDER BY due.user_game_id;
    END IF;

    -- Advance only the watchers due for this listing. Preserve their
    -- last known price if this lookup returned no price.
    INSERT INTO wishlist_price_checks (user_game_id, listing_id, last_checked_at, last_price)
    SELECT due.user_game_id, p_listing_id, v_checked_at, COALESCE(p_new_price, v_old_price)
    FROM wishlist_price_schedule due
    WHERE due.listing_id = p_listing_id
      AND (due.next_check_epoch IS NULL OR due.next_check_epoch <= v_checked_epoch)
    ON DUPLICATE KEY UPDATE
        last_checked_at = v_checked_at,
        last_price = COALESCE(p_new_price, wishlist_price_checks.last_price);

COMMIT;
END //
DELIMITER ;

-- ============================================
-- STATUS HISTORY + ACTIVITY FEED TRIGGERS
-- ============================================
-- status_history was in the schema from the start but nothing ever wrote
-- to it. these triggers fill it in automatically every time a game is
-- added or its status changes (wishlist -> backlog when you buy it,
-- backlog -> playing -> completed, etc), so the backend can't forget to.
-- <=> is mysql's null-safe "equals", so we only log real changes
DELIMITER //
DROP TRIGGER IF EXISTS trg_user_games_status_insert //
CREATE TRIGGER trg_user_games_status_insert
AFTER INSERT ON user_games
FOR EACH ROW
BEGIN
    INSERT INTO status_history (user_game_id, old_status, new_status)
    VALUES (NEW.user_game_id, NULL, NEW.status);

    -- and the friends feed (status -> what it means to your friends)
    INSERT INTO activity_events (user_id, event_type, game_id)
    VALUES (NEW.user_id,
            CASE NEW.status WHEN 'want_to_play' THEN 'wishlisted' WHEN 'backlog' THEN 'bought'
                            WHEN 'playing' THEN 'started' ELSE 'finished' END,
            NEW.game_id);
END //

DROP TRIGGER IF EXISTS trg_user_games_status_update //
CREATE TRIGGER trg_user_games_status_update
AFTER UPDATE ON user_games
FOR EACH ROW
BEGIN
    IF NOT (OLD.status <=> NEW.status) THEN
        INSERT INTO status_history (user_game_id, old_status, new_status)
        VALUES (NEW.user_game_id, OLD.status, NEW.status);

        INSERT INTO activity_events (user_id, event_type, game_id)
        VALUES (NEW.user_id,
                CASE NEW.status WHEN 'want_to_play' THEN 'wishlisted' WHEN 'backlog' THEN 'bought'
                                WHEN 'playing' THEN 'started' ELSE 'finished' END,
                NEW.game_id);
    END IF;
END //

-- writing a review shows up in your friends' feeds too (with the rating)
DROP TRIGGER IF EXISTS trg_reviews_activity //
CREATE TRIGGER trg_reviews_activity
AFTER INSERT ON reviews
FOR EACH ROW
BEGIN
    INSERT INTO activity_events (user_id, event_type, game_id, detail)
    VALUES (NEW.user_id, 'reviewed', NEW.game_id, CONCAT(NEW.rating, '/10'));
END //
DELIMITER ;

-- ============================================
-- VIEW: CURRENT_BEST_PRICES
-- ============================================
-- shows each game's cheapest current listing across every
-- platform it's sold on. built on top of listings + platforms + games --
-- exactly the kind of "3+ table join, computed on the fly instead of
-- stored" case a view is for. current_price changes constantly, so we
-- don't want to cache "cheapest price" anywhere, we want it computed
-- fresh every time from listings.current_price.
-- heads up: if a game is tied for cheapest on two stores (like $19.99 on
-- both steam and gog) it shows up twice, once per store. kept it that way
-- on purpose since it's useful to see every store that has the best price
CREATE OR REPLACE VIEW current_best_prices AS
SELECT
    g.game_id,
    g.title,
    p.name          AS platform_name,
    l.current_price,
    l.regular_price,
    -- % off, worked out on the fly. NULL if we don't know the regular
    -- price, 0 if it's not on sale
    CASE WHEN l.regular_price > 0
         THEN ROUND((l.regular_price - l.current_price) / l.regular_price * 100)
    END             AS discount_percent,
    l.currency,
    l.listing_url,
    l.last_checked_at
FROM listings l
JOIN games g      ON g.game_id = l.game_id
JOIN platforms p  ON p.platform_id = l.platform_id
WHERE l.current_price = (
    SELECT MIN(l2.current_price)
    FROM listings l2
    WHERE l2.game_id = l.game_id
      AND l2.current_price IS NOT NULL
);

-- recap:
-- users            - accounts
-- games            - the actual games (title, genre, dev/publisher, etc) -- imported or user-submitted, mods point at their base game
-- user_games       - connects users to games: wishlist (want_to_play) or library (backlog/playing/completed)
-- status_history   - logs status changes over time
-- lists            - custom lists people make
-- list_items       - connects lists to games
-- follows          - who's following who
-- activity_events  - the friends feed, filled by triggers
-- loans            - lending physical copies between users (transaction #1)
-- reviews          - public reviews
-- tags             - labels like vr, mobile, mod
-- game_tags        - connects games to tags
-- platforms              - steam, xbox, playstation store, epic, gog, etc
-- listings               - a game's price on a specific platform right now
-- game_sources           - each store's id/title/link for a game, so one game = one row in games
-- price_history          - every price we've ever logged for a listing
-- notification_categories - user-defined groups like "hunting hard" or "muted", each with its own check schedule
-- price_alerts           - wishlist + target price, tagged with a category, gets triggered on a price drop (transaction #2)
-- import_log             - tracks api/price-check runs
