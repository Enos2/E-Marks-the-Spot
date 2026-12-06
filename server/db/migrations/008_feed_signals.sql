-- PROJECT: E Marks the Spot
-- FILE: server/db/migrations/008_feed_signals.sql
-- STATUS: NEW FILE
--
-- PURPOSE:
--   Adds what E-Rank v2 needs: anonymous counters of how often each mark is shown and opened, the member's explicit interest picks, and fast text matching for ranked search.
--
-- DETAILED EXPLANATION:
--   mark_feed_hourly   one row per mark per hour with TWO NUMBERS: impressions (shown on someone's screen) and opens (someone opened it from a feed). There is NO user id here:
--                      who saw what is never stored. Rows older than 14 days are deleted automatically by the server. The ranking engine uses them to learn which marks people
--                      actually respond to (a smoothed "appeal" rate).
--   user_interests     three new columns: explicit_categories and explicit_tags (what the member picked in "What do you enjoy?") and picker_done_at (they answered or skipped, so
--                      the question is not asked again). Explicit picks are NOT erased by "forget what the feed learned"; the member edits them separately.
--   Trigram indexes    pg_trgm makes "contains this word" searches on titles and place names fast. The extension is created inside a protected block: if the database does not
--                      allow it, the migration still succeeds (search then works, just more slowly) and a notice is printed.
--
-- AI NOTE: NEVER edit this file after it has been applied. Add 009_*.sql for further changes.

CREATE TABLE mark_feed_hourly (
  mark_id     UUID NOT NULL REFERENCES marks(id) ON DELETE CASCADE,
  hour        TIMESTAMPTZ NOT NULL,
  impressions INTEGER NOT NULL DEFAULT 0 CHECK (impressions >= 0),
  opens       INTEGER NOT NULL DEFAULT 0 CHECK (opens >= 0),
  PRIMARY KEY (mark_id, hour)
);
CREATE INDEX idx_mark_feed_hourly_hour ON mark_feed_hourly(hour);

ALTER TABLE user_interests
  ADD COLUMN explicit_categories TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN explicit_tags       TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN picker_done_at      TIMESTAMPTZ;

DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_trgm could not be enabled (%). Search will work without trigram indexes.', SQLERRM;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
    CREATE INDEX IF NOT EXISTS idx_marks_title_trgm ON marks USING gin (title gin_trgm_ops);
    CREATE INDEX IF NOT EXISTS idx_marks_place_trgm ON marks USING gin (place_name gin_trgm_ops);
  END IF;
END $$;

-- File: server/db/migrations/008_feed_signals.sql
-- End of file