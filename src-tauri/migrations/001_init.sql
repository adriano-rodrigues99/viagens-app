CREATE TABLE trips(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, starts_on TEXT, ends_on TEXT, note TEXT,
  created_at TEXT NOT NULL, archived_at TEXT);
CREATE TABLE monitors(
  id INTEGER PRIMARY KEY, trip_id INTEGER REFERENCES trips(id), kind TEXT NOT NULL,
  title TEXT NOT NULL, params_json TEXT NOT NULL, limit_pp INTEGER,
  created_at TEXT NOT NULL, paused_at TEXT, archived_at TEXT);
-- status NULL enquanto a checagem roda
CREATE TABLE checks(
  id INTEGER PRIMARY KEY, monitor_id INTEGER NOT NULL REFERENCES monitors(id),
  started_at TEXT NOT NULL, finished_at TEXT, status TEXT, error TEXT);
CREATE TABLE offers(
  id INTEGER PRIMARY KEY, check_id INTEGER NOT NULL REFERENCES checks(id),
  option_key TEXT, price_pp INTEGER, price_total INTEGER, summary TEXT NOT NULL,
  details_json TEXT NOT NULL, link TEXT, sold_out INTEGER NOT NULL DEFAULT 0);
CREATE TABLE changes(
  id INTEGER PRIMARY KEY, monitor_id INTEGER NOT NULL REFERENCES monitors(id), option_key TEXT,
  check_id INTEGER NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL,
  old_pp INTEGER, new_pp INTEGER, notified_at TEXT);
CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE INDEX idx_offers_check ON offers(check_id);
CREATE INDEX idx_checks_monitor ON checks(monitor_id, started_at);
CREATE INDEX idx_changes_at ON changes(at);
