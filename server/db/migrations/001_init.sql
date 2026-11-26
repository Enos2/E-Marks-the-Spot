-- File: server/db/migrations/001_init.sql
-- Purpose: Initial database schema for E Marks the Spot: roles and permissions (ranked admins), users, sessions (refresh tokens),
--          audit log, marks (PostGIS points and footstep trails), media, likes, comments, reshares, follows, blocks and reports.
-- Project: E Marks the Spot
-- STATUS: NEW FILE
--
-- AI NOTE: NEVER edit this file after it has been applied to any database. Add 002_*.sql, 003_*.sql, etc. instead.
--          Locations use GEOGRAPHY(Point, 4326) = longitude, latitude order: ST_MakePoint(lng, lat). Do not swap them.
--          "friends" visibility means a MUTUAL accepted follow (both users follow each other).

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS citext;

-- ---------------------------------------------------------------------------
-- Shared trigger: keep updated_at fresh
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------
-- Roles, ranks and permissions (multiple admin levels)
-- A higher rank outranks a lower rank. An actor may only manage users with a STRICTLY lower rank.
-- ---------------------------------------------------------------------------
CREATE TABLE roles (
  id          SMALLSERIAL PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  rank        SMALLINT NOT NULL CHECK (rank BETWEEN 0 AND 100),
  is_admin    BOOLEAN NOT NULL DEFAULT FALSE,
  description TEXT
);

CREATE TABLE permissions (
  id          SMALLSERIAL PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE,
  description TEXT
);

CREATE TABLE role_permissions (
  role_id       SMALLINT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id SMALLINT NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

INSERT INTO roles (name, rank, is_admin, description) VALUES
  ('user',        0,   FALSE, 'Regular explorer'),
  ('support',     30,  TRUE,  'Support agent: helps users and reads reports'),
  ('moderator',   50,  TRUE,  'Moderates content, handles reports, can suspend users'),
  ('admin',       80,  TRUE,  'Manages users, hunts and lower admins'),
  ('super_admin', 100, TRUE,  'Full control including roles, AI settings and system');

INSERT INTO permissions (code, description) VALUES
  ('users.read',       'View user accounts'),
  ('users.suspend',    'Suspend or unsuspend users'),
  ('users.ban',        'Ban users'),
  ('users.delete',     'Delete users'),
  ('roles.assign',     'Assign roles strictly below own rank'),
  ('reports.read',     'View reports'),
  ('reports.handle',   'Resolve or dismiss reports'),
  ('content.moderate', 'Hide or remove marks, comments and media'),
  ('hunts.manage',     'Manage treasure hunts'),
  ('audit.read',       'Read the audit log'),
  ('ai.configure',     'Configure AI support features'),
  ('system.manage',    'Manage system settings');

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON (
     (r.name = 'support'   AND p.code IN ('users.read', 'reports.read'))
  OR (r.name = 'moderator' AND p.code IN ('users.read', 'users.suspend', 'reports.read', 'reports.handle', 'content.moderate'))
  OR (r.name = 'admin'     AND p.code IN ('users.read', 'users.suspend', 'users.ban', 'roles.assign', 'reports.read', 'reports.handle', 'content.moderate', 'hunts.manage', 'audit.read'))
  OR (r.name = 'super_admin')
);

-- ---------------------------------------------------------------------------
-- Users
-- ---------------------------------------------------------------------------
CREATE TABLE users (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email              CITEXT NOT NULL UNIQUE,
  username           CITEXT NOT NULL UNIQUE CHECK (username ~ '^[A-Za-z0-9_]{3,30}$'),
  display_name       TEXT NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 60),
  password_hash      TEXT NOT NULL,
  role_id            SMALLINT NOT NULL REFERENCES roles(id),
  status             TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'banned', 'deleted')),
  email_verified_at  TIMESTAMPTZ,
  failed_login_count INTEGER NOT NULL DEFAULT 0,
  locked_until       TIMESTAMPTZ,
  totp_secret_enc    TEXT,                       -- AES-256-GCM encrypted (see security-core.ts encryptField)
  totp_enabled       BOOLEAN NOT NULL DEFAULT FALSE,
  avatar_url         TEXT,
  bio                TEXT CHECK (bio IS NULL OR char_length(bio) <= 500),
  default_visibility TEXT NOT NULL DEFAULT 'private' CHECK (default_visibility IN ('private', 'friends', 'public')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at      TIMESTAMPTZ
);
CREATE INDEX idx_users_role ON users(role_id);
CREATE INDEX idx_users_status ON users(status);
CREATE TRIGGER trg_users_updated BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- Sessions: rotating refresh tokens. Only the SHA-256 hash of a token is stored, never the token itself.
-- family_id groups a login chain so a reused (stolen) token can revoke the whole family.
-- ---------------------------------------------------------------------------
CREATE TABLE refresh_tokens (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id   UUID NOT NULL,
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  revoked_at  TIMESTAMPTZ,
  replaced_by UUID,
  user_agent  TEXT,
  ip          INET,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_refresh_user ON refresh_tokens(user_id);
CREATE INDEX idx_refresh_family ON refresh_tokens(family_id);
CREATE INDEX idx_refresh_expires ON refresh_tokens(expires_at);

-- ---------------------------------------------------------------------------
-- Audit log: every sensitive or administrative action. Append-only by convention (never UPDATE or DELETE rows).
-- ---------------------------------------------------------------------------
CREATE TABLE audit_logs (
  id          BIGSERIAL PRIMARY KEY,
  actor_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_role  TEXT,
  action      TEXT NOT NULL,
  target_type TEXT,
  target_id   TEXT,
  metadata    JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip          INET,
  request_id  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_actor ON audit_logs(actor_id, created_at DESC);
CREATE INDEX idx_audit_action ON audit_logs(action, created_at DESC);

-- ---------------------------------------------------------------------------
-- Marks: a remembered spot. Optional footstep trail as a LineString.
-- ---------------------------------------------------------------------------
CREATE TABLE marks (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id            UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title               TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  description         TEXT CHECK (description IS NULL OR char_length(description) <= 2000),
  location            GEOGRAPHY(Point, 4326) NOT NULL,
  accuracy_m          REAL CHECK (accuracy_m IS NULL OR accuracy_m >= 0),
  trail               GEOGRAPHY(LineString, 4326),
  place_name          TEXT CHECK (place_name IS NULL OR char_length(place_name) <= 160),
  category            TEXT NOT NULL DEFAULT 'general'
                      CHECK (category IN ('nature', 'adventure', 'food', 'city', 'culture', 'event', 'general')),
  transport_mode      TEXT CHECK (transport_mode IS NULL OR transport_mode IN
                      ('walking', 'running', 'cycling', 'motorbike', 'car', 'matatu', 'bus', 'train', 'boat', 'flight', 'other')),
  visibility          TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'friends', 'public')),
  hide_exact_location BOOLEAN NOT NULL DEFAULT FALSE,
  visited_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  like_count          INTEGER NOT NULL DEFAULT 0 CHECK (like_count >= 0),
  comment_count       INTEGER NOT NULL DEFAULT 0 CHECK (comment_count >= 0),
  reshare_count       INTEGER NOT NULL DEFAULT 0 CHECK (reshare_count >= 0),
  moderation_status   TEXT NOT NULL DEFAULT 'ok' CHECK (moderation_status IN ('ok', 'hidden', 'removed')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at          TIMESTAMPTZ
);
CREATE INDEX idx_marks_location ON marks USING GIST (location);
CREATE INDEX idx_marks_owner ON marks(owner_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_marks_public ON marks(created_at DESC) WHERE visibility = 'public' AND deleted_at IS NULL;
CREATE TRIGGER trg_marks_updated BEFORE UPDATE ON marks FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE mark_media (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mark_id    UUID NOT NULL REFERENCES marks(id) ON DELETE CASCADE,
  owner_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url        TEXT NOT NULL,
  kind       TEXT NOT NULL DEFAULT 'photo' CHECK (kind IN ('photo', 'video')),
  width      INTEGER,
  height     INTEGER,
  bytes      INTEGER CHECK (bytes IS NULL OR bytes >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_media_mark ON mark_media(mark_id);

CREATE TABLE mark_likes (
  mark_id    UUID NOT NULL REFERENCES marks(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (mark_id, user_id)
);

CREATE TABLE mark_comments (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mark_id    UUID NOT NULL REFERENCES marks(id) ON DELETE CASCADE,
  author_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id  UUID REFERENCES mark_comments(id) ON DELETE CASCADE,
  body       TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX idx_comments_mark ON mark_comments(mark_id, created_at);

CREATE TABLE mark_reshares (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mark_id    UUID NOT NULL REFERENCES marks(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  caption    TEXT CHECK (caption IS NULL OR char_length(caption) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (mark_id, user_id)
);

-- ---------------------------------------------------------------------------
-- Social graph
-- ---------------------------------------------------------------------------
CREATE TABLE follows (
  follower_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  followee_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status      TEXT NOT NULL DEFAULT 'accepted' CHECK (status IN ('pending', 'accepted')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (follower_id, followee_id),
  CHECK (follower_id <> followee_id)
);
CREATE INDEX idx_follows_followee ON follows(followee_id);

CREATE TABLE blocks (
  blocker_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);

-- ---------------------------------------------------------------------------
-- Reports (user flags content or people; handled by moderators)
-- ---------------------------------------------------------------------------
CREATE TABLE reports (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('user', 'mark', 'comment', 'media')),
  target_id   UUID NOT NULL,
  reason      TEXT NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 1000),
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  handled_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  handled_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_reports_status ON reports(status, created_at);

-- File: server/db/migrations/001_init.sql
-- End of file