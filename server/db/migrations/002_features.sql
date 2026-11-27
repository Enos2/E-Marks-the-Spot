-- PROJECT: E Marks the Spot
-- FILE: server/db/migrations/002_features.sql
-- STATUS: NEW FILE
--
-- PURPOSE:
--   Second database migration. Adds EVERYTHING the planned server modules need, in one go, so later feature work does not
--   require more schema files: richer user and mark columns, email/password tokens, share links, photo upload tracking,
--   notifications and push tokens, treasure hunts (checkpoints, members, progress, chat), the "I am lost" help system
--   (emergency contacts, helper profiles, help requests and responses), admin settings, AI usage counters and new
--   admin permissions.
--
-- DETAILED EXPLANATION:
--   USERS        follow_policy (open or approve-first), locale, 2FA replay protection (totp_last_step) and recovery code
--                hashes, and deletion bookkeeping (deletion_requested_at, deleted_at).
--   user_tokens  single-use hashed tokens for "verify email" and "reset password" (the token itself is never stored).
--   MARKS        tags, share_trail (owner opts to show the footstep trail to others), trail distance/duration and a
--                generated full-text search column with a GIN index.
--   mark_media   public_id (Cloudinary), caption and sort_order.   media_uploads tracks signed uploads so a user can only
--                attach files they uploaded themselves.   mark_shares are revocable, expiring share links.
--   notifications / push_tokens   in-app notifications and Expo push registration.
--   HUNTS        hunts, hunt_checkpoints (location, radius, secret code hash, points), hunt_members (owner, organizer,
--                player; invited/requested/active), hunt_progress (finds with the GPS position used) and hunt_messages (chat).
--   HELP SYSTEM  emergency_contacts (phone and email are ENCRYPTED), helper_profiles (opt-in nearby helpers with last known
--                location), help_requests and help_responses.
--   app_settings (admin-tunable JSON settings), ai_usage (per-user daily AI counter).
--   PERMISSIONS  stats.read, help.view, users.force_logout, settings.manage, mapped to the admin ranks.
--
-- AI NOTE: NEVER edit this file after it has been applied. Add 003_*.sql for further changes.
--          Locations are GEOGRAPHY(Point, 4326): ST_MakePoint(longitude, latitude) - longitude FIRST.

-- ---------------------------------------------------------------------------
-- Users
-- ---------------------------------------------------------------------------
ALTER TABLE users
  ADD COLUMN follow_policy         TEXT NOT NULL DEFAULT 'open' CHECK (follow_policy IN ('open', 'approval')),
  ADD COLUMN locale                TEXT NOT NULL DEFAULT 'en',
  ADD COLUMN totp_last_step        BIGINT,
  ADD COLUMN totp_recovery_hashes  TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN deletion_requested_at TIMESTAMPTZ,
  ADD COLUMN deleted_at            TIMESTAMPTZ;

CREATE TABLE user_tokens (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose    TEXT NOT NULL CHECK (purpose IN ('email_verify', 'password_reset')),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_user_tokens_user ON user_tokens(user_id, purpose);

-- ---------------------------------------------------------------------------
-- Marks: extra columns, search, media details
-- ---------------------------------------------------------------------------
ALTER TABLE marks
  ADD COLUMN tags             TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN share_trail      BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN trail_distance_m REAL,
  ADD COLUMN trail_duration_s INTEGER,
  ADD COLUMN search_vector    tsvector GENERATED ALWAYS AS (
    to_tsvector('simple', coalesce(title, '') || ' ' || coalesce(description, '') || ' ' || coalesce(place_name, ''))
  ) STORED,
  ADD CONSTRAINT marks_tags_max CHECK (cardinality(tags) <= 10);

CREATE INDEX idx_marks_search ON marks USING GIN (search_vector);
CREATE INDEX idx_marks_tags ON marks USING GIN (tags);
CREATE INDEX idx_marks_visited ON marks(owner_id, visited_at DESC) WHERE deleted_at IS NULL;

ALTER TABLE mark_media
  ADD COLUMN public_id  TEXT,
  ADD COLUMN caption    TEXT CHECK (caption IS NULL OR char_length(caption) <= 300),
  ADD COLUMN sort_order SMALLINT NOT NULL DEFAULT 0;

CREATE TABLE mark_shares (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mark_id    UUID NOT NULL REFERENCES marks(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  view_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_mark_shares_mark ON mark_shares(mark_id);

CREATE TABLE media_uploads (
  public_id  TEXT PRIMARY KEY,
  owner_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose    TEXT NOT NULL CHECK (purpose IN ('mark', 'avatar', 'hunt', 'checkpoint')),
  attached   BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_media_uploads_owner ON media_uploads(owner_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Notifications and push
-- ---------------------------------------------------------------------------
CREATE TABLE notifications (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  data       JSONB NOT NULL DEFAULT '{}'::jsonb,
  read_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_notifications_user ON notifications(user_id, created_at DESC);
CREATE INDEX idx_notifications_unread ON notifications(user_id) WHERE read_at IS NULL;

CREATE TABLE push_tokens (
  token        TEXT PRIMARY KEY,
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform     TEXT NOT NULL CHECK (platform IN ('ios', 'android', 'web')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_push_tokens_user ON push_tokens(user_id);

-- ---------------------------------------------------------------------------
-- Treasure hunts
-- ---------------------------------------------------------------------------
CREATE TABLE hunts (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title              TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  description        TEXT CHECK (description IS NULL OR char_length(description) <= 2000),
  cover_url          TEXT,
  visibility         TEXT NOT NULL DEFAULT 'invite_only' CHECK (visibility IN ('open', 'invite_only')),
  status             TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'ended')),
  reveal_mode        TEXT NOT NULL DEFAULT 'sequential' CHECK (reveal_mode IN ('sequential', 'free')),
  starts_at          TIMESTAMPTZ,
  ends_at            TIMESTAMPTZ,
  max_players        INTEGER CHECK (max_players IS NULL OR max_players BETWEEN 2 AND 10000),
  area_hint          GEOGRAPHY(Point, 4326),          -- approximate public start area, NOT a checkpoint
  area_hint_radius_m INTEGER CHECK (area_hint_radius_m IS NULL OR area_hint_radius_m BETWEEN 100 AND 100000),
  join_code_hash     TEXT,
  moderation_status  TEXT NOT NULL DEFAULT 'ok' CHECK (moderation_status IN ('ok', 'hidden', 'removed')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at         TIMESTAMPTZ
);
CREATE INDEX idx_hunts_owner ON hunts(owner_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_hunts_open ON hunts(created_at DESC) WHERE visibility = 'open' AND status = 'active' AND deleted_at IS NULL;
CREATE INDEX idx_hunts_area ON hunts USING GIST (area_hint);
CREATE TRIGGER trg_hunts_updated BEFORE UPDATE ON hunts FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE hunt_checkpoints (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hunt_id          UUID NOT NULL REFERENCES hunts(id) ON DELETE CASCADE,
  sort_order       SMALLINT NOT NULL,
  title            TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  clue             TEXT NOT NULL CHECK (char_length(clue) BETWEEN 1 AND 1000),
  location         GEOGRAPHY(Point, 4326) NOT NULL,
  radius_m         INTEGER NOT NULL DEFAULT 30 CHECK (radius_m BETWEEN 5 AND 500),
  secret_code_hash TEXT,
  points           INTEGER NOT NULL DEFAULT 10 CHECK (points BETWEEN 0 AND 1000),
  requires_photo   BOOLEAN NOT NULL DEFAULT FALSE,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (hunt_id, sort_order)
);
CREATE INDEX idx_checkpoints_hunt ON hunt_checkpoints(hunt_id, sort_order);

CREATE TABLE hunt_members (
  hunt_id   UUID NOT NULL REFERENCES hunts(id) ON DELETE CASCADE,
  user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role      TEXT NOT NULL DEFAULT 'player' CHECK (role IN ('owner', 'organizer', 'player')),
  status    TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('invited', 'requested', 'active', 'left', 'removed')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (hunt_id, user_id)
);
CREATE INDEX idx_hunt_members_user ON hunt_members(user_id, status);

CREATE TABLE hunt_progress (
  hunt_id        UUID NOT NULL REFERENCES hunts(id) ON DELETE CASCADE,
  user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  checkpoint_id  UUID NOT NULL REFERENCES hunt_checkpoints(id) ON DELETE CASCADE,
  found_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  location       GEOGRAPHY(Point, 4326),
  accuracy_m     REAL,
  photo_url      TEXT,
  points_awarded INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (hunt_id, user_id, checkpoint_id)
);
CREATE INDEX idx_hunt_progress_user ON hunt_progress(hunt_id, user_id, found_at DESC);

CREATE TABLE hunt_messages (
  id         BIGSERIAL PRIMARY KEY,
  hunt_id    UUID NOT NULL REFERENCES hunts(id) ON DELETE CASCADE,
  author_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body       TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX idx_hunt_messages_hunt ON hunt_messages(hunt_id, id);

-- ---------------------------------------------------------------------------
-- "I am lost" help system
-- ---------------------------------------------------------------------------
CREATE TABLE emergency_contacts (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name           TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  relationship   TEXT CHECK (relationship IS NULL OR char_length(relationship) <= 40),
  phone_enc      TEXT,                                   -- AES-256-GCM encrypted
  email_enc      TEXT,                                   -- AES-256-GCM encrypted
  linked_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  notify_kinds   TEXT[] NOT NULL DEFAULT ARRAY['lost', 'medical', 'safety'],
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (phone_enc IS NOT NULL OR email_enc IS NOT NULL OR linked_user_id IS NOT NULL)
);
CREATE INDEX idx_emergency_contacts_user ON emergency_contacts(user_id);

CREATE TABLE helper_profiles (
  user_id          UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enabled          BOOLEAN NOT NULL DEFAULT FALSE,    -- opt-in: nobody is a helper unless they choose to be
  radius_m         INTEGER NOT NULL DEFAULT 3000 CHECK (radius_m BETWEEN 500 AND 20000),
  medical_trained  BOOLEAN NOT NULL DEFAULT FALSE,
  last_location    GEOGRAPHY(Point, 4326),
  last_seen_at     TIMESTAMPTZ,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_helpers_location ON helper_profiles USING GIST (last_location) WHERE enabled;

CREATE TABLE help_requests (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind               TEXT NOT NULL CHECK (kind IN ('lost', 'directions', 'medical', 'safety')),
  message            TEXT CHECK (message IS NULL OR char_length(message) <= 500),
  location           GEOGRAPHY(Point, 4326) NOT NULL,
  accuracy_m         REAL,
  status             TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved', 'cancelled')),
  hunt_id            UUID REFERENCES hunts(id) ON DELETE SET NULL,
  notified_contacts  INTEGER NOT NULL DEFAULT 0,
  notified_helpers   INTEGER NOT NULL DEFAULT 0,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at        TIMESTAMPTZ
);
CREATE INDEX idx_help_requester ON help_requests(requester_id, created_at DESC);
CREATE INDEX idx_help_status ON help_requests(status, created_at DESC);
CREATE INDEX idx_help_location ON help_requests USING GIST (location) WHERE status IN ('open', 'acknowledged');

CREATE TABLE help_responses (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id   UUID NOT NULL REFERENCES help_requests(id) ON DELETE CASCADE,
  responder_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message      TEXT CHECK (message IS NULL OR char_length(message) <= 500),
  eta_minutes  INTEGER CHECK (eta_minutes IS NULL OR eta_minutes BETWEEN 0 AND 600),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (request_id, responder_id)
);

-- ---------------------------------------------------------------------------
-- Admin-tunable settings and AI usage
-- ---------------------------------------------------------------------------
CREATE TABLE app_settings (
  key        TEXT PRIMARY KEY,
  value      JSONB NOT NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO app_settings (key, value) VALUES ('ai', '{"enabled": true}'::jsonb);

CREATE TABLE ai_usage (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day     DATE NOT NULL,
  count   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);

-- ---------------------------------------------------------------------------
-- New admin permissions
-- ---------------------------------------------------------------------------
INSERT INTO permissions (code, description) VALUES
  ('stats.read',         'View dashboard statistics'),
  ('help.view',          'View help requests for safety review'),
  ('users.force_logout', 'End all sessions of a user'),
  ('settings.manage',    'Change application settings');

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON (
     (p.code = 'stats.read'         AND r.name IN ('support', 'moderator', 'admin', 'super_admin'))
  OR (p.code = 'help.view'          AND r.name IN ('moderator', 'admin', 'super_admin'))
  OR (p.code = 'users.force_logout' AND r.name IN ('admin', 'super_admin'))
  OR (p.code = 'settings.manage'    AND r.name = 'super_admin')
)
WHERE p.code IN ('stats.read', 'help.view', 'users.force_logout', 'settings.manage');

-- File: server/db/migrations/002_features.sql
-- End of file