-- Item statuses become new / review / listed / sold / kept, and where an item is listed
-- becomes a field: listed_on_json (channel ids) + listed_at (the day it first went up).
--
-- SQLite cannot change a CHECK constraint in place, so `items` is rebuilt.
-- Dropping the old table runs an implicit DELETE, and photos has ON DELETE CASCADE:
-- the photo rows are copied aside first and put back after the swap.
PRAGMA defer_foreign_keys = on;

CREATE TABLE photos_backup AS SELECT * FROM photos;

CREATE TABLE items_new (
  id                INTEGER PRIMARY KEY,
  name              TEXT    NOT NULL DEFAULT '',
  brand             TEXT,
  size              TEXT,
  where_sell        TEXT,
  season            TEXT    NOT NULL DEFAULT 'now' CHECK (season IN ('now', 'spring')),
  note              TEXT,
  owner_note        TEXT,
  vinted_text       TEXT,
  list_price        REAL,
  min_price         REAL,
  buy_price         REAL,
  sell_price        REAL,
  sold_at           TEXT,
  status            TEXT    NOT NULL DEFAULT 'new'
                    CHECK (status IN ('new', 'review', 'listed', 'sold', 'kept')),
  prev_status       TEXT,
  interest          TEXT    NOT NULL DEFAULT 'none' CHECK (interest IN ('none', 'low', 'mid', 'high')),
  views             INTEGER,
  likes             INTEGER,
  type              TEXT,
  colors_json       TEXT    NOT NULL DEFAULT '[]',
  tags_json         TEXT    NOT NULL DEFAULT '[]',
  pieces            INTEGER NOT NULL DEFAULT 1,
  created_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  sold_on           TEXT    REFERENCES channels(id),
  ship_cost         REAL,
  listed_on_json    TEXT    NOT NULL DEFAULT '[]', -- channel ids the item is up on, e.g. ["vinted","willhaben"]
  listed_at         TEXT,                          -- YYYY-MM-DD it first went up; NULL = unknown
  status_changed_at TEXT,
  stale_checked_at  TEXT                           -- last time a stale listing was dealt with
);

INSERT INTO items_new (
  id, name, brand, size, where_sell, season, note, owner_note, vinted_text,
  list_price, min_price, buy_price, sell_price, sold_at, status, prev_status, interest,
  views, likes, type, colors_json, tags_json, pieces, created_at, updated_at, sold_on, ship_cost,
  listed_on_json
)
SELECT
  id, name, brand, size, where_sell, season, note, owner_note, vinted_text,
  list_price, min_price, buy_price, sell_price, sold_at,
  CASE status WHEN 'to_list' THEN 'review' WHEN 'maybe_keep' THEN 'review' ELSE status END,
  CASE prev_status WHEN 'to_list' THEN 'review' WHEN 'maybe_keep' THEN 'review' ELSE prev_status END,
  interest, views, likes, type, colors_json,
  -- "Maybe keep" folds into Review; a tag keeps that information.
  CASE WHEN status = 'maybe_keep' OR prev_status = 'maybe_keep'
       THEN json_insert(CASE WHEN json_valid(tags_json) THEN tags_json ELSE '[]' END, '$[#]', 'maybe-keep')
       ELSE tags_json END,
  pieces, created_at, updated_at, sold_on, ship_cost,
  -- Listed (and sold-from-listed) items: guess the channels from the free-text "Sell on".
  CASE WHEN status = 'listed' OR prev_status = 'listed' THEN
    COALESCE((SELECT json_group_array(ch.id) FROM (
      SELECT c.id FROM channels c
      WHERE instr(lower(COALESCE(items.where_sell, '')), lower(c.label)) > 0
      ORDER BY c.position) ch), '[]')
  ELSE '[]' END
FROM items;

DROP TABLE items;
ALTER TABLE items_new RENAME TO items;

-- Put back photo rows the drop removed through ON DELETE CASCADE.
INSERT INTO photos SELECT * FROM photos_backup WHERE id NOT IN (SELECT id FROM photos);
DROP TABLE photos_backup;

-- App settings, changed on the Settings page.
CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT INTO settings (key, value) VALUES ('stale_days', '14');
