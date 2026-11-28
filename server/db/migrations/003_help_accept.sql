-- PROJECT: E Marks the Spot
-- FILE: server/db/migrations/003_help_accept.sql
-- STATUS: NEW FILE
--
-- PURPOSE:
--   Small third migration for the "I am lost" help system: lets the person in need ACCEPT a specific helper (only then does that
--   helper see the exact location), tracks when the live location was last updated, and adds a few lookup indexes.
--
-- DETAILED EXPLANATION:
--   help_responses.accepted_at   NULL = the helper only offered to help; a timestamp = the requester accepted this helper, and
--                                only from then on may that helper see the exact position (before that: an approximate position).
--   help_requests.last_location_at  when the requester's position was last refreshed (used to rate-limit location updates and to
--                                tell helpers how fresh the position is).
--   Indexes make "which requests did this helper answer", "which hunts is this member in" and "who lists me as a contact" fast.
--
-- AI NOTE: NEVER edit this file after it has been applied. Add 004_*.sql for further changes.

ALTER TABLE help_responses ADD COLUMN accepted_at TIMESTAMPTZ;
ALTER TABLE help_requests  ADD COLUMN last_location_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE INDEX idx_help_responses_responder ON help_responses(responder_id);
CREATE INDEX idx_hunt_members_hunt ON hunt_members(hunt_id, status);
CREATE INDEX idx_emergency_contacts_linked ON emergency_contacts(linked_user_id) WHERE linked_user_id IS NOT NULL;

-- File: server/db/migrations/003_help_accept.sql
-- End of file