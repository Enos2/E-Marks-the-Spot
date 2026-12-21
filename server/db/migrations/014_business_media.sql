-- PROJECT: E Marks the Spot
-- FILE: server/db/migrations/014_business_media.sql
-- STATUS: NEW FILE
--
-- PURPOSE:
--   Logos and photos for business listings (Places), with moderator approval before the public sees them.
--
-- DETAILED EXPLANATION:
--   business_media    one row per picture of a listing: kind "logo" (at most one, enforced by a unique partial index; a new logo replaces the old one) or "photo" (at most 4, enforced in code).
--                     status: pending (just uploaded, visible only to the owner and moderators) or approved (public, but ONLY while the listing itself is public). public_id is the Cloudinary name
--                     (unique); url is the delivery link we built ourselves from our own cloud name (never a link given by a client). Rejecting a picture deletes the row and the cloud copy.
--   The pictures are uploaded with the existing signed-upload flow (media_uploads, purpose 'hunt'), so no change to the media module or its constraints is needed.
--
-- AI NOTE: NEVER edit this file after it has been applied. Add 015_*.sql for further changes. Never show a pending picture to the public.

CREATE TABLE business_media (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  public_id   TEXT NOT NULL UNIQUE,
  url         TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('logo', 'photo')),
  width       INTEGER,
  height      INTEGER,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_business_media_business ON business_media(business_id, kind, created_at);
CREATE UNIQUE INDEX uniq_business_logo ON business_media(business_id) WHERE kind = 'logo';
CREATE INDEX idx_business_media_pending ON business_media(created_at) WHERE status = 'pending';

-- File: server/db/migrations/014_business_media.sql
-- End of file