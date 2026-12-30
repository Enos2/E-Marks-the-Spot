-- PROJECT: E Marks the Spot
-- FILE: server/db/migrations/016_media_garbage.sql
-- STATUS: NEW FILE
--
-- PURPOSE:
--   Makes sure picture files in the cloud are removed when the database rows that point to them are deleted (a deleted mark, a deleted business listing, a deleted account).
--
-- DETAILED EXPLANATION:
--   media_garbage     a queue of Cloudinary file names (public ids) that nothing in the database points to any more.
--   The trigger       queue_media_garbage() runs AFTER every row is deleted from mark_media or business_media, including rows that disappear because a mark, a listing or a whole account was deleted
--                     (cascading deletes also fire it). If the row had a public id, the id is added to the queue. This catches EVERY deletion path without changing any module.
--   The job           jobs/media-garbage.ts (every 15 minutes) takes ids from the queue, skips any file that is still referenced (so a row that was deleted and created again with the same file is never
--                     destroyed), deletes the rest from Cloudinary and empties the queue.
--   Pictures that were only uploaded but never attached are already cleaned by the hourly maintenance. Avatars and hunt cover pictures have no row with a public id of their own, so they are NOT covered here.
--
-- AI NOTE: NEVER edit this file after it has been applied. Add 017_*.sql for further changes. If another table starts storing a Cloudinary public_id, add the same trigger for it in a new migration.

CREATE TABLE media_garbage (
  public_id TEXT PRIMARY KEY,
  queued_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_media_garbage_queued ON media_garbage(queued_at);

CREATE OR REPLACE FUNCTION queue_media_garbage() RETURNS trigger AS $$
BEGIN
  IF OLD.public_id IS NOT NULL AND OLD.public_id <> '' THEN
    INSERT INTO media_garbage (public_id) VALUES (OLD.public_id) ON CONFLICT (public_id) DO NOTHING;
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_mark_media_garbage AFTER DELETE ON mark_media FOR EACH ROW EXECUTE FUNCTION queue_media_garbage();
CREATE TRIGGER trg_business_media_garbage AFTER DELETE ON business_media FOR EACH ROW EXECUTE FUNCTION queue_media_garbage();

-- File: server/db/migrations/016_media_garbage.sql
-- End of file