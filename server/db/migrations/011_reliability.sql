-- PROJECT: E Marks the Spot
-- FILE: server/db/migrations/011_reliability.sql
-- STATUS: NEW FILE
--
-- PURPOSE:
--   Tables for the email retry queue and the built-in error tracker.
--
-- DETAILED EXPLANATION:
--   email_outbox   emails waiting to be sent (payment receipts, the weekly summary ...). status: queued (waiting, possibly for a retry), sending (a server instance is sending it right now),
--                  sent, dead (gave up after too many tries, or the provider said the address or message is permanently wrong) and cancelled (an admin dropped it).
--                  attempts counts tries; next_attempt_at says when a queued message is due. PRIVACY: as soon as a message is sent (or cancelled) its text and HTML are WIPED; only the
--                  recipient, subject, kind and timing stay for a few days so support can answer "did my receipt go out?". user_id is SET NULL when the member is deleted.
--   error_events   one row per KIND of unexpected server error (grouped by a fingerprint of its type, normalised message and code location), with how often and when it happened. The message is
--                  SCRUBBED before it is stored (emails, tokens, database addresses and long numbers removed). It holds NO request body, NO address (IP), NO member id: only the route pattern
--                  (like POST /api/v1/marks/:id) and the server's own request id, which you can look up in the log. status: open, resolved or ignored; a resolved error that happens again reopens.
--
-- AI NOTE: NEVER edit this file after it has been applied. Add 012_*.sql for further changes. Never store request bodies, IPs or member ids in error_events.

CREATE TABLE email_outbox (
  id              BIGSERIAL PRIMARY KEY,
  user_id         UUID REFERENCES users(id) ON DELETE SET NULL,
  kind            TEXT NOT NULL,
  to_email        TEXT NOT NULL,
  subject         TEXT NOT NULL,
  text_body       TEXT NOT NULL,
  html_body       TEXT,
  headers         JSONB NOT NULL DEFAULT '{}'::jsonb,
  status          TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'dead', 'cancelled')),
  attempts        INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_error      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at         TIMESTAMPTZ
);
CREATE INDEX idx_email_outbox_due ON email_outbox(next_attempt_at) WHERE status = 'queued';
CREATE INDEX idx_email_outbox_status ON email_outbox(status, created_at DESC);
CREATE TRIGGER trg_email_outbox_updated BEFORE UPDATE ON email_outbox FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE error_events (
  id                BIGSERIAL PRIMARY KEY,
  fingerprint       TEXT NOT NULL UNIQUE,
  name              TEXT NOT NULL,
  message           TEXT NOT NULL,
  stack_top         TEXT,
  route             TEXT,
  status_code       INTEGER,
  occurrences       INTEGER NOT NULL DEFAULT 1,
  first_seen        TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen         TIMESTAMPTZ NOT NULL DEFAULT now(),
  status            TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'ignored')),
  sample_request_id TEXT
);
CREATE INDEX idx_error_events_status_seen ON error_events(status, last_seen DESC);

-- File: server/db/migrations/011_reliability.sql
-- End of file