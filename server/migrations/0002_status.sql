-- DEC-026: what every booth last said about itself, and the messages sent to staff

CREATE TABLE booth_status (
  booth_id TEXT PRIMARY KEY REFERENCES booths(id),
  last_seen TEXT NOT NULL,
  version TEXT,
  state TEXT,
  -- JSON: {"CODE": "message", ...} — empty object = everything fine
  problems TEXT NOT NULL DEFAULT '{}',
  -- 1 = the booth was closed on purpose; silence is then normal
  closed INTEGER NOT NULL DEFAULT 0,
  -- set once staff were told the booth is silent
  offline_since TEXT
);

-- written first, sent afterwards, so a message survives a LINE outage
CREATE TABLE alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  booth_id TEXT,
  text TEXT NOT NULL,
  sent_at TEXT
);
CREATE INDEX alerts_unsent ON alerts (at) WHERE sent_at IS NULL;
