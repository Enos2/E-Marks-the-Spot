-- PROJECT: E Marks the Spot
-- FILE: server/db/migrations/010_payments.sql
-- STATUS: NEW FILE
--
-- PURPOSE:
--   Tables for paid "Plus" memberships: the payments (M-Pesa), a log of payment events for disputes, and who currently has Plus.
--
-- DETAILED EXPLANATION:
--   payments          one row per purchase attempt. status: pending (waiting for the member to enter their M-Pesa PIN), succeeded, failed, cancelled (the member refused) or expired
--                     (nobody answered). We store the amount in Kenyan shillings, the plan, the provider's request ids and the M-Pesa RECEIPT number (unique, so one receipt can never pay
--                     twice), and only the LAST 4 DIGITS of the phone number (data minimisation: the full number is used once to send the prompt and is never saved).
--                     The partial unique index allows at most ONE pending payment per member, which prevents double charges from double clicks.
--   payment_events    a small audit trail for each payment: callback received, confirmed with the provider, amount mismatch, duplicate receipt, manual reconcile... The detail never contains a phone number.
--   memberships       who has Plus and until when (one row per member). Payments are one-off (no automatic renewal): each successful payment EXTENDS current_period_end.
--                     granted_by_admin is true when the latest extension was a gift from an admin.
--
-- AI NOTE: NEVER edit this file after it has been applied. Add 011_*.sql for further changes. Never store a full phone number here.

CREATE TABLE payments (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider            TEXT NOT NULL CHECK (provider IN ('mpesa', 'simulated')),
  plan_code           TEXT NOT NULL CHECK (plan_code IN ('plus_month', 'plus_year')),
  amount_kes          INTEGER NOT NULL CHECK (amount_kes > 0),
  status              TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'failed', 'cancelled', 'expired')),
  merchant_request_id TEXT,
  checkout_request_id TEXT UNIQUE,
  mpesa_receipt       TEXT UNIQUE,
  phone_last4         TEXT CHECK (phone_last4 IS NULL OR phone_last4 ~ '^[0-9]{4}$'),
  result_code         INTEGER,
  result_desc         TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at             TIMESTAMPTZ
);
CREATE INDEX idx_payments_user ON payments(user_id, created_at DESC);
CREATE INDEX idx_payments_status ON payments(status, created_at DESC);
CREATE UNIQUE INDEX uniq_payment_pending_per_user ON payments(user_id) WHERE status = 'pending';
CREATE TRIGGER trg_payments_updated BEFORE UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE payment_events (
  id         BIGSERIAL PRIMARY KEY,
  payment_id UUID REFERENCES payments(id) ON DELETE SET NULL,
  kind       TEXT NOT NULL,
  detail     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_payment_events_payment ON payment_events(payment_id, created_at DESC);

CREATE TABLE memberships (
  user_id            UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  plan               TEXT NOT NULL DEFAULT 'plus',
  started_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  current_period_end TIMESTAMPTZ NOT NULL,
  last_payment_id    UUID REFERENCES payments(id) ON DELETE SET NULL,
  granted_by_admin   BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_memberships_end ON memberships(current_period_end);
CREATE TRIGGER trg_memberships_updated BEFORE UPDATE ON memberships FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- File: server/db/migrations/010_payments.sql
-- End of file