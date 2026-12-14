-- Satisfaction surveys ("how happy were you?" with 4 faces) after an event or each quarter.
-- Anonymous: a response is tied to a random device token (hashed), never to the employee's name,
-- so one device answers once and staff only ever see totals and unsigned comments.
-- Idempotent: the Worker also applies this file on existing databases (src/lib.ts ensureSchema).
-- Keep statements free of ';' inside strings.

CREATE TABLE IF NOT EXISTS surveys (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT    NOT NULL,
  event_id   INTEGER REFERENCES events(id) ON DELETE SET NULL,  -- optional: the event being rated
  start_at   INTEGER,                                           -- NULL = open now
  end_at     INTEGER,                                           -- NULL = until closed by staff
  closed     INTEGER NOT NULL DEFAULT 0,                        -- 1 = closed by staff
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS survey_responses (
  survey_id  INTEGER NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  voter_hash TEXT    NOT NULL,                                   -- sha256 of the device's survey token
  rating     INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 4),     -- 4 very happy, 3 happy, 2 satisfied, 1 not satisfied
  comment    TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (survey_id, voter_hash)
);
CREATE INDEX IF NOT EXISTS idx_survey_responses_survey ON survey_responses(survey_id, created_at);
