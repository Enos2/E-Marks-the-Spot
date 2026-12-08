-- PROJECT: E Marks the Spot
-- FILE: server/db/migrations/009_jobs.sql
-- STATUS: NEW FILE
--
-- PURPOSE:
--   Tables for the background job runner, the permanent daily feed totals, and the opt-in weekly email summary.
--
-- DETAILED EXPLANATION:
--   job_runs              one row per run of a background job (name, when it started and finished, ok or failed, what it did, any error, and whether the schedule or an admin started it).
--                         The UNIQUE partial index uniq_job_running allows only ONE row with status 'running' per job name. That is the LOCK that stops two server instances from running the
--                         same job at the same time, and it works behind connection poolers (unlike session locks). A run that never finished (the server crashed) is marked failed after 30 minutes.
--   mark_feed_daily       the hourly feed counters (mark_feed_hourly, kept about 2 weeks) rolled up into one row per mark per DAY (Africa/Nairobi days), kept 400 days. Like the hourly table it
--                         has NO user id: only two numbers (impressions, opens) per mark per day. Creator Insights reads it for older days.
--   digest_subscriptions  who asked for the weekly email summary. enabled is FALSE until the member turns it on (opt-in). last_sent_at prevents sending twice in one week.
--
-- AI NOTE: NEVER edit this file after it has been applied. Add 010_*.sql for further changes. Never add a user id to mark_feed_daily.

CREATE TABLE job_runs (
  id           BIGSERIAL PRIMARY KEY,
  name         TEXT NOT NULL,
  started_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at  TIMESTAMPTZ,
  status       TEXT NOT NULL CHECK (status IN ('running', 'ok', 'failed')),
  triggered_by TEXT NOT NULL DEFAULT 'schedule' CHECK (triggered_by IN ('schedule', 'manual')),
  details      JSONB NOT NULL DEFAULT '{}'::jsonb,
  error        TEXT
);
CREATE INDEX idx_job_runs_name_time ON job_runs(name, started_at DESC);
CREATE UNIQUE INDEX uniq_job_running ON job_runs(name) WHERE status = 'running';

CREATE TABLE mark_feed_daily (
  mark_id     UUID NOT NULL REFERENCES marks(id) ON DELETE CASCADE,
  day         DATE NOT NULL,
  impressions INTEGER NOT NULL DEFAULT 0 CHECK (impressions >= 0),
  opens       INTEGER NOT NULL DEFAULT 0 CHECK (opens >= 0),
  PRIMARY KEY (mark_id, day)
);
CREATE INDEX idx_mark_feed_daily_day ON mark_feed_daily(day);

CREATE TABLE digest_subscriptions (
  user_id      UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enabled      BOOLEAN NOT NULL DEFAULT FALSE,
  last_sent_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER trg_digest_subscriptions_updated BEFORE UPDATE ON digest_subscriptions FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- File: server/db/migrations/009_jobs.sql
-- End of file