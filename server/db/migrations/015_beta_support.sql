-- PROJECT: E Marks the Spot
-- FILE: server/db/migrations/015_beta_support.sql
-- STATUS: NEW FILE
--
-- PURPOSE:
--   Tables for the closed beta and for caring for members: the record of accepted Terms, invite codes, the support inbox, and a fix so payment records survive account deletion.
--
-- DETAILED EXPLANATION:
--   terms_acceptances  which version of the Terms and Privacy Policy a member accepted, and when (one row per member and version). Holds no address (IP) and nothing else.
--   invite_codes       one-time codes for invite-only sign-up (closed beta). A code can be claimed (briefly reserved while a sign-up is in progress), used (by whom, when), revoked, or expire.
--   support_tickets / support_messages   a member's message to the team, the replies, and the follow-ups. category: bug, question, safety, account, other. status: open, answered, closed.
--   payments.user_id   changed to ON DELETE SET NULL (and allowed to be empty): when a member deletes their account, the payment RECORD (amount, plan, receipt number, last 4 digits) is kept for the
--                      accounting period the Privacy Policy promises, instead of being deleted with the account.
--
-- AI NOTE: NEVER edit this file after it has been applied. Add 016_*.sql for further changes.

CREATE TABLE terms_acceptances (
  id          BIGSERIAL PRIMARY KEY,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version     TEXT NOT NULL,
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, version)
);

CREATE TABLE invite_codes (
  code       TEXT PRIMARY KEY,
  note       TEXT CHECK (note IS NULL OR char_length(note) <= 80),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  claimed_at TIMESTAMPTZ,
  used_at    TIMESTAMPTZ,
  used_by    UUID REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX idx_invite_codes_created ON invite_codes(created_at DESC);

CREATE TABLE support_tickets (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category            TEXT NOT NULL CHECK (category IN ('bug', 'question', 'safety', 'account', 'other')),
  subject             TEXT NOT NULL CHECK (char_length(subject) BETWEEN 3 AND 120),
  status              TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'answered', 'closed')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_staff_reply_at TIMESTAMPTZ
);
CREATE INDEX idx_support_tickets_user ON support_tickets(user_id, created_at DESC);
CREATE INDEX idx_support_tickets_status ON support_tickets(status, created_at);
CREATE TRIGGER trg_support_tickets_updated BEFORE UPDATE ON support_tickets FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE support_messages (
  id          BIGSERIAL PRIMARY KEY,
  ticket_id   UUID NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  author_kind TEXT NOT NULL CHECK (author_kind IN ('member', 'staff')),
  author_id   UUID REFERENCES users(id) ON DELETE SET NULL,
  body        TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_support_messages_ticket ON support_messages(ticket_id, created_at);

-- Payment records are kept for accounting after an account is deleted.
ALTER TABLE payments ALTER COLUMN user_id DROP NOT NULL;
DO $$
DECLARE c RECORD;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'payments'::regclass AND contype = 'f' AND pg_get_constraintdef(oid) LIKE '%REFERENCES users%' LOOP
    EXECUTE format('ALTER TABLE payments DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE payments ADD CONSTRAINT payments_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;

-- File: server/db/migrations/015_beta_support.sql
-- End of file