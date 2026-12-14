-- RASF Plus: offers and discounts for employees (partner, discount, optional code/link/image, validity).
-- Idempotent: the Worker also applies this file on existing databases (src/lib.ts ensureSchema).
-- Keep statements free of ';' inside strings.

CREATE TABLE IF NOT EXISTS offers (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT    NOT NULL,                                  -- e.g. خصم على الاشتراك السنوي
  partner     TEXT    NOT NULL,                                  -- the business giving the offer
  category    TEXT,                                              -- e.g. مطاعم، صحة، سفر
  discount    TEXT,                                              -- short badge, e.g. ٢٠٪ or اشترِ ١ واحصل على ١
  description TEXT,                                              -- how to use it, conditions
  code        TEXT,                                              -- optional promo code
  link        TEXT,                                              -- optional https link
  media_id    INTEGER REFERENCES media(id) ON DELETE SET NULL,   -- optional image from the media library
  start_at    INTEGER,                                           -- NULL = visible now
  end_at      INTEGER,                                           -- NULL = no expiry
  hidden      INTEGER NOT NULL DEFAULT 0,                        -- 1 = hidden by staff
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_offers_visible ON offers(hidden, end_at);
