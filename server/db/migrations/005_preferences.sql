-- PROJECT: E Marks the Spot
-- FILE: server/db/migrations/005_preferences.sql
-- STATUS: NEW FILE
--
-- PURPOSE:
--   Adds account PREFERENCES: the chosen website theme (so it follows the member to every device) and which kinds of notifications they want.
--
-- DETAILED EXPLANATION:
--   user_preferences has at most one row per member (created the first time they change a setting; a member without a row simply has the defaults).
--     theme          the id of the chosen theme ("heritage", "sunrise", "midnight", "auto", or any future theme); NULL means "never chosen".
--                    The server only checks the SHAPE of the text (letters, digits, dashes); the apps decide what an unknown theme means (they fall back to "auto").
--     notify_*       turn off likes, comments (and replies), reshares, new followers / follow requests, and treasure hunt news. All default to ON.
--     push_enabled   when OFF, notifications still appear inside the app but no push message is sent to the phone. Default ON.
--   NOT CONTROLLABLE (by design): help alerts, "I am lost" responses, moderation notices and admin messages are always delivered, because they concern safety and rules.
--
-- AI NOTE: NEVER edit this file after it has been applied. The code that reads these columns is in server/src/lib/notify.ts and server/src/modules/preferences/preferences.ts.

CREATE TABLE user_preferences (
  user_id         UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  theme           TEXT CHECK (theme IS NULL OR theme ~ '^[a-z0-9-]{1,30}$'),
  notify_likes    BOOLEAN NOT NULL DEFAULT TRUE,
  notify_comments BOOLEAN NOT NULL DEFAULT TRUE,
  notify_reshares BOOLEAN NOT NULL DEFAULT TRUE,
  notify_follows  BOOLEAN NOT NULL DEFAULT TRUE,
  notify_hunts    BOOLEAN NOT NULL DEFAULT TRUE,
  push_enabled    BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER trg_user_preferences_updated BEFORE UPDATE ON user_preferences FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- File: server/db/migrations/005_preferences.sql
-- End of file