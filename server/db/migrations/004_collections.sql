-- PROJECT: E Marks the Spot
-- FILE: server/db/migrations/004_collections.sql
-- STATUS: NEW FILE
--
-- PURPOSE:
--   Adds COLLECTIONS: named lists of marks ("Weekend in Naivasha", "Best nyama choma") that a member can keep private, share with friends or make public.
--
-- DETAILED EXPLANATION:
--   collections        one row per list: owner, title (1-80 characters), description (up to 500), visibility (private / friends / public, the same three levels as marks),
--                      created/updated times (updated_at is maintained by the same trigger function the other tables use).
--   collection_marks   which marks are in which collection. A mark can be in many collections. The primary key (collection_id, mark_id) makes adding the same mark twice harmless.
--   Deleting a collection removes its rows here (ON DELETE CASCADE); deleting a mark or a user also cleans up automatically.
--   IMPORTANT PRIVACY NOTE: putting a mark into a collection NEVER changes who can see the mark. When someone views a collection, every mark in it is still checked
--   against the normal mark visibility rules, so a private mark simply does not appear for other people, even inside a public collection.
--
-- AI NOTE: NEVER edit this file after it has been applied. Add 006_*.sql for further changes. The server code is in server/src/modules/collections/collections.ts.

CREATE TABLE collections (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  description TEXT CHECK (description IS NULL OR char_length(description) <= 500),
  visibility  TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'friends', 'public')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_collections_owner ON collections(owner_id, created_at DESC, id DESC);
CREATE TRIGGER trg_collections_updated BEFORE UPDATE ON collections FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE collection_marks (
  collection_id UUID NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  mark_id       UUID NOT NULL REFERENCES marks(id) ON DELETE CASCADE,
  added_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (collection_id, mark_id)
);
CREATE INDEX idx_collection_marks_mark ON collection_marks(mark_id);

-- File: server/db/migrations/004_collections.sql
-- End of file