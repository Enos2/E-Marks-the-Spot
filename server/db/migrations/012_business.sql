-- PROJECT: E Marks the Spot
-- FILE: server/db/migrations/012_business.sql
-- STATUS: NEW FILE
--
-- PURPOSE:
--   Tables for the Places directory (local business listings) and for sponsored treasure hunts, and lets members report a listing.
--
-- DETAILED EXPLANATION:
--   businesses          one row per listing. A member may own up to 3. The location is a PUBLIC point (the business chose to show where it is). status: pending (waiting for a moderator),
--                       approved, rejected (with review_note) or suspended. A listing is shown to the public only while status = 'approved' AND listed_until is in the future: the moderator
--                       who approves it sets the listing period (a business pays offline; payment_reference is a free note such as an M-Pesa receipt). featured puts a listing first in the
--                       directory, always with a visible "Featured" label. slug is the readable web address (name plus random letters).
--   hunt_sponsorships   "Sponsored by <business>" on a treasure hunt. One sponsor per hunt (hunt_id is the key). The sponsor and the hunt must have the SAME owner (checked by the
--                       server), and a moderator approves the label (status pending / approved / rejected).
--   reports             the existing table; its allowed target types are widened to include 'business' so members can report a listing.
--
-- AI NOTE: NEVER edit this file after it has been applied. Add 013_*.sql for further changes. Never add tracking of who views a listing.

CREATE TABLE businesses (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  slug              TEXT NOT NULL UNIQUE,
  name              TEXT NOT NULL CHECK (char_length(name) BETWEEN 2 AND 80),
  category          TEXT NOT NULL CHECK (category IN ('food', 'stay', 'activity', 'guide', 'shop', 'transport', 'other')),
  description       TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 1000),
  address_text      TEXT CHECK (address_text IS NULL OR char_length(address_text) <= 200),
  location          GEOGRAPHY(Point, 4326) NOT NULL,
  phone             TEXT CHECK (phone IS NULL OR char_length(phone) <= 30),
  website           TEXT CHECK (website IS NULL OR (website ~ '^https://' AND char_length(website) <= 200)),
  opening_hours     TEXT CHECK (opening_hours IS NULL OR char_length(opening_hours) <= 300),
  status            TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'suspended')),
  review_note       TEXT CHECK (review_note IS NULL OR char_length(review_note) <= 300),
  listed_until      TIMESTAMPTZ,
  featured          BOOLEAN NOT NULL DEFAULT FALSE,
  payment_reference TEXT CHECK (payment_reference IS NULL OR char_length(payment_reference) <= 60),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_at       TIMESTAMPTZ
);
CREATE INDEX idx_businesses_owner ON businesses(owner_id);
CREATE INDEX idx_businesses_status ON businesses(status, created_at);
CREATE INDEX idx_businesses_location ON businesses USING GIST (location);
CREATE TRIGGER trg_businesses_updated BEFORE UPDATE ON businesses FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE hunt_sponsorships (
  hunt_id     UUID PRIMARY KEY REFERENCES hunts(id) ON DELETE CASCADE,
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  message     TEXT CHECK (message IS NULL OR char_length(message) <= 200),
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ
);
CREATE INDEX idx_hunt_sponsorships_business ON hunt_sponsorships(business_id);
CREATE INDEX idx_hunt_sponsorships_status ON hunt_sponsorships(status, created_at);

ALTER TABLE reports DROP CONSTRAINT IF EXISTS reports_target_type_check;
ALTER TABLE reports ADD CONSTRAINT reports_target_type_check CHECK (target_type IN ('user', 'mark', 'comment', 'media', 'collection', 'business'));

-- File: server/db/migrations/012_business.sql
-- End of file