/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/lib/notify.ts
 * STATUS: UPDATED FILE - notifyUsers() now respects each member's notification preferences (migration 005): muted categories are not saved or pushed, and members who turned
 *         push off still get the in-app notification. Safety notifications (help., moderation., admin., system.) are always delivered.
 *
 * PURPOSE:
 *   Sends notifications to people: it saves an in-app notification (the bell list inside the app) and, at the same time,
 *   sends a push notification to their phones through Expo's push service.
 *
 * DETAILED EXPLANATION:
 *   notifyUsers(ids, payload) / notifyUser(id, payload):
 *     1. Asks the preferences table which of the recipients muted this KIND of notification or turned push off (one query for all recipients).
 *        Kinds: mark.liked -> likes, mark.commented and comment.replied -> comments, mark.reshared -> reshares, follow.* -> follows, hunt.* -> hunts.
 *        MANDATORY types (help., moderation., admin., system.) skip this check completely: they are always saved and always pushed.
 *     2. Inserts one row per remaining user into the notifications table (one query for any number of users).
 *     3. Fires the push messages in the background (never blocks or fails the request that triggered them) to the users who have push on.
 *   pushToUsers(): looks up each user's registered push tokens, sends them to Expo in chunks of 100, and DELETES tokens that
 *   Expo reports as "DeviceNotRegistered" (app uninstalled), keeping the table clean. It does NOT check preferences (callers that use it directly decide who gets a push).
 *   Everything here is "best effort": a failure is logged as a warning and swallowed, because a missing notification must never
 *   break a like, a comment or - above all - an "I am lost" alert. If the preferences table cannot be read, EVERYONE is notified (fail open).
 *   PRIVACY: push messages travel through Expo and the phone's lock screen. Keep titles and bodies short and DO NOT put exact
 *   coordinates, emails or phone numbers in them; put identifiers in `data` and let the app fetch the details after sign-in.
 *   Push is switched off globally with EXPO_PUSH_ENABLED=false.
 *
 * USED BY: social (likes, comments, follows), hunts, help, admin modules.
 *
 * AI NOTE: Check blocks BEFORE calling notify (do not notify someone who blocked the actor). `type` is a short machine name such
 *          as "mark.liked", "mark.commented", "follow.new", "follow.request", "hunt.invite", "help.alert", "help.response".
 *          A NEW notification type that members should be able to mute must be added to CATEGORY_COLUMNS below (and to the preferences module and migration).
 */
import { env, logger } from "../config/config";
import { query } from "../db/database";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_TOKEN_RE = /^(Expo|Exponent)PushToken\[.+\]$/;

/** Types that are ALWAYS delivered (safety and rules). */
const MANDATORY_TYPE = /^(help\.|moderation\.|admin\.|system\.)/;

/** Which preference column mutes which type. Column names are fixed here and are the only ones ever put into SQL. */
const CATEGORY_COLUMNS: Array<{ pattern: RegExp; column: string }> = [
  { pattern: /^mark\.liked$/, column: "notify_likes" },
  { pattern: /^(mark\.commented|comment\.replied)$/, column: "notify_comments" },
  { pattern: /^mark\.reshared$/, column: "notify_reshares" },
  { pattern: /^follow\./, column: "notify_follows" },
  { pattern: /^hunt\./, column: "notify_hunts" },
];

export interface NotificationPayload {
  type: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  /** Set false to save the in-app notification without sending a push message. */
  push?: boolean;
}

async function sendChunk(tokens: string[], title: string, body: string, data: Record<string, unknown>): Promise<void> {
  const headers: Record<string, string> = { Accept: "application/json", "Content-Type": "application/json" };
  if (env.EXPO_ACCESS_TOKEN) headers["Authorization"] = `Bearer ${env.EXPO_ACCESS_TOKEN}`;

  const response = await fetch(EXPO_PUSH_URL, {
    method: "POST",
    headers,
    body: JSON.stringify(tokens.map((to) => ({ to, title, body, data, sound: "default", priority: "high" }))),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    logger.warn({ status: response.status }, "Expo push request failed");
    return;
  }

  const json = (await response.json()) as { data?: Array<{ status: string; details?: { error?: string } }> };
  const dead: string[] = [];
  (json.data ?? []).forEach((ticket, index) => {
    const token = tokens[index];
    if (token && ticket.status === "error" && ticket.details?.error === "DeviceNotRegistered") dead.push(token);
  });
  if (dead.length > 0) await query("DELETE FROM push_tokens WHERE token = ANY($1::text[])", [dead]);
}

/** Sends a push message to every registered device of the given users. Never throws. Does not check preferences. */
export async function pushToUsers(userIds: string[], title: string, body: string, data: Record<string, unknown> = {}): Promise<void> {
  if (!env.EXPO_PUSH_ENABLED || userIds.length === 0) return;
  try {
    const result = await query<{ token: string }>("SELECT token FROM push_tokens WHERE user_id = ANY($1::uuid[])", [userIds]);
    const tokens = result.rows.map((r) => r.token).filter((t) => EXPO_TOKEN_RE.test(t));
    for (let i = 0; i < tokens.length; i += 100) {
      await sendChunk(tokens.slice(i, i + 100), title, body, data);
    }
  } catch (err) {
    logger.warn({ err }, "Push notification failed");
  }
}

/**
 * Splits the recipients into who gets the in-app notification and who also gets a push, according to their preferences.
 * Members without a preferences row have everything on. Fails open: on any error everybody is notified.
 */
async function applyPreferences(userIds: string[], type: string): Promise<{ inApp: string[]; push: string[] }> {
  if (MANDATORY_TYPE.test(type)) return { inApp: userIds, push: userIds };
  const column = CATEGORY_COLUMNS.find((entry) => entry.pattern.test(type))?.column ?? null;
  try {
    const result = await query<{ user_id: string; muted: boolean; push_enabled: boolean }>(
      `SELECT user_id, ${column ? `NOT ${column}` : "FALSE"} AS muted, push_enabled FROM user_preferences WHERE user_id = ANY($1::uuid[])`,
      [userIds],
    );
    const muted = new Set(result.rows.filter((row) => row.muted).map((row) => row.user_id));
    const noPush = new Set(result.rows.filter((row) => !row.push_enabled).map((row) => row.user_id));
    const inApp = userIds.filter((id) => !muted.has(id));
    return { inApp, push: inApp.filter((id) => !noPush.has(id)) };
  } catch (err) {
    logger.warn({ err, type }, "Could not read notification preferences; notifying everyone");
    return { inApp: userIds, push: userIds };
  }
}

/** Creates in-app notifications for many users and fires pushes. Returns how many users were notified. Never throws. */
export async function notifyUsers(userIds: string[], payload: NotificationPayload): Promise<number> {
  const unique = [...new Set(userIds)];
  if (unique.length === 0) return 0;
  try {
    const { inApp, push } = await applyPreferences(unique, payload.type);
    if (inApp.length === 0) return 0;

    const title = payload.title.slice(0, 120);
    const body = payload.body.slice(0, 500);
    await query(
      `INSERT INTO notifications (user_id, type, title, body, data)
       SELECT unnest($1::uuid[]), $2, $3, $4, $5::jsonb`,
      [inApp, payload.type, title, body, JSON.stringify(payload.data ?? {})],
    );
    if (payload.push !== false && push.length > 0) void pushToUsers(push, title, body, { type: payload.type, ...(payload.data ?? {}) });
    return inApp.length;
  } catch (err) {
    logger.warn({ err, type: payload.type }, "Could not create notifications");
    return 0;
  }
}

export async function notifyUser(userId: string, payload: NotificationPayload): Promise<void> {
  await notifyUsers([userId], payload);
}

// File: server/src/lib/notify.ts
// End of file