-- PROJECT: E Marks the Spot
-- FILE: server/db/migrations/013_ops_alerts.sql
-- STATUS: NEW FILE
--
-- PURPOSE:
--   Remembers what the operations alert job has already reported, so the same problem is not reported again and again.
--
-- DETAILED EXPLANATION:
--   ops_alert_state has one row per kind of alert (errors_spike, emails_dead, emails_backlog, payments_stuck, listings_waiting, jobs_failed): when it was last sent and the last value seen
--   (for errors_spike the last total of error occurrences, which is the baseline for the next check). It holds no personal data. The rules are in src/lib/alert-rules.ts.
--
-- AI NOTE: NEVER edit this file after it has been applied. Add 014_*.sql for further changes.

CREATE TABLE ops_alert_state (
  key          TEXT PRIMARY KEY,
  last_sent_at TIMESTAMPTZ,
  last_value   BIGINT,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER trg_ops_alert_state_updated BEFORE UPDATE ON ops_alert_state FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- File: server/db/migrations/013_ops_alerts.sql
-- End of file