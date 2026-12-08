-- DEC-047: back office — how each booth's computer is doing, every problem it ever had, and LINE alert settings per booth

-- JSON from the booth: {"cpu": 12, "memFreeMb": 2048, "memTotalMb": 8192, "diskFreeGb": 120.5, "uptimeMin": 300}
ALTER TABLE booth_status ADD COLUMN metrics TEXT;

-- one row per problem from when it started to when it went away (ended_at NULL = still there)
--   code: the booth's own codes (CAMERA, PRINTER, PAYMENT, DISK, …), OFFLINE (server heard nothing), INCIDENT (one-off, ended at once)
CREATE TABLE booth_problems (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booth_id TEXT NOT NULL,
  code TEXT NOT NULL,
  message TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT
);
CREATE INDEX booth_problems_open ON booth_problems (booth_id, code) WHERE ended_at IS NULL;
CREATE INDEX booth_problems_started ON booth_problems (started_at);

-- no row = alerts on, all day
CREATE TABLE booth_alert_settings (
  booth_id TEXT PRIMARY KEY REFERENCES booths(id),
  enabled INTEGER NOT NULL DEFAULT 1,
  -- 'HH:MM' Bangkok time; both set = alerts only between them (close before open = overnight)
  open_time TEXT,
  close_time TEXT,
  -- alerts off until this instant (UTC ISO)
  muted_until TEXT,
  updated_at TEXT NOT NULL
);
