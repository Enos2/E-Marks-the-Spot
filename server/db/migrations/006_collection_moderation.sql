-- PROJECT: E Marks the Spot
-- FILE: server/db/migrations/006_collection_moderation.sql
-- STATUS: NEW FILE
--
-- PURPOSE:
--   Lets moderators hide or remove shared collections, and lets members REPORT a collection.
--
-- DETAILED EXPLANATION:
--   1. collections.moderation_status ('ok' / 'hidden' / 'removed', default 'ok') works exactly like marks.moderation_status: a hidden or removed collection is invisible to everyone
--      except its owner (the owner sees a notice). The partial index keeps "show me what is moderated" fast.
--   2. The reports table only accepted the target types user, mark, comment and media. This migration replaces that CHECK so 'collection' is allowed too.
--      A small DO block first drops EVERY check constraint on reports that mentions target_type (whatever it is called), then one clean constraint is added. Safe to run on a table
--      that has existing reports.
--
-- AI NOTE: NEVER edit this file after it has been applied. Add 007_*.sql for further changes.

ALTER TABLE collections
  ADD COLUMN moderation_status TEXT NOT NULL DEFAULT 'ok' CHECK (moderation_status IN ('ok', 'hidden', 'removed'));
CREATE INDEX idx_collections_moderation ON collections(moderation_status) WHERE moderation_status <> 'ok';

DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'reports'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%target_type%'
  LOOP
    EXECUTE format('ALTER TABLE reports DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE reports
  ADD CONSTRAINT reports_target_type_check CHECK (target_type IN ('user', 'mark', 'comment', 'media', 'collection'));

-- File: server/db/migrations/006_collection_moderation.sql
-- End of file