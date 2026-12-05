-- PROJECT: E Marks the Spot
-- FILE: server/db/migrations/007_feed_ranking.sql
-- STATUS: NEW FILE
--
-- PURPOSE:
--   Tables and indexes for the content ranking engine "E-Rank" (see server/docs/RANKING.md): what the feed has learned about a member's interests, the member's "show less" choices,
--   and indexes that keep the ranking queries fast.
--
-- DETAILED EXPLANATION:
--   user_interests   one row per member: how much they like each category and tag (numbers between 0 and 1, learned from their own likes, comments, reshares, saves and marks, newest counting most).
--                    The server recalculates it when it is older than 6 hours. reset_at is set when the member presses "forget what the feed learned": the engine then ignores everything they did
--                    BEFORE that moment. Nothing here is shown to anyone but the member.
--   feed_feedback    the member's "show less" choices: hide one mark, show less from an author, less of a category, less of a tag. UNIQUE so pressing twice is harmless.
--   Indexes          time-ordered lookups of likes, comments, reshares and saves per mark (for "what happened in the last 48 hours"), open reports per target, followers per person
--                    and recent public marks. All use IF NOT EXISTS, so it is safe even if an earlier migration already created a similar one.
--
-- AI NOTE: NEVER edit this file after it has been applied. Add 008_*.sql for further changes.

CREATE TABLE user_interests (
  user_id          UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  category_weights JSONB NOT NULL DEFAULT '{}'::jsonb,
  tag_weights      JSONB NOT NULL DEFAULT '{}'::jsonb,
  computed_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  reset_at         TIMESTAMPTZ
);

CREATE TABLE feed_feedback (
  id         BIGSERIAL PRIMARY KEY,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('hide_mark', 'less_author', 'less_category', 'less_tag')),
  target_key TEXT NOT NULL CHECK (char_length(target_key) BETWEEN 1 AND 64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, kind, target_key)
);
CREATE INDEX IF NOT EXISTS idx_feed_feedback_user ON feed_feedback(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_mark_likes_mark_time ON mark_likes(mark_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mark_comments_mark_time ON mark_comments(mark_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_mark_reshares_mark_time ON mark_reshares(mark_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_collection_marks_mark_time ON collection_marks(mark_id, added_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_open_target ON reports(target_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS idx_follows_followee ON follows(followee_id, status);
CREATE INDEX IF NOT EXISTS idx_marks_created_public ON marks(created_at DESC) WHERE visibility = 'public' AND deleted_at IS NULL AND moderation_status = 'ok';

-- File: server/db/migrations/007_feed_ranking.sql
-- End of file