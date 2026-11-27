/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/lib/notify.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Sends notifications to people: it saves an in-app notification (the bell list inside the app) and, at the same time,
 *   sends a push notification to their phones through Expo's push service.
 *
 * DETAILED EXPLANATION:
 *   notifyUsers(ids, payload) / notifyUser(id, payload):
 *     1. Inserts one row per user into the notifications table (one query for any number of users).
 *     2. Fires the push messages in the background (never blocks or fails the request that triggered them).
 *   pushToUsers(): looks up each user's registered push tokens, sends them to Expo in chunks of 100, and DELETES tokens that
 *   Expo reports as "DeviceNotRegistered" (app uninstalled), keeping the table clean.
 *   Everything here is "best effort": a failure is logged as a warning and swallowed, because a missing notification must never
 *   break a like, a comment or - above all - an "I am lost" alert.
 *   PRIVACY: push messages travel through Expo and the phone's lock screen. Keep titles and bodies short and DO NOT put exact
 *   coordinates, emails or phone numbers in them; put identifiers in `data` and let the app fetch the details after sign-in.
 *   Push is switched off globally with EXPO_PUSH_ENABLED=false.
 *
 * USED BY: social (likes, comments, follows), hunts, help, admin modules.
 *
 * AI NOTE: Check blocks BEFORE calling notify (do not notify someone who blocked the actor). `type` is a short machine name such
 *          as "mark.liked", "mark.commented", "follow.new", "follow.request", "hunt.invite", "help.alert", "help.response".
 */
import { env, logger } from "../config/config";
import { query } from "../db/database";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_TOKEN_RE = /^(Expo|Exponent)PushToken\[.+\]$/;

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

/** Sends a push message to every registered device of the given users. Never throws. */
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

/** Creates in-app notifications for many users and fires pushes. Returns how many users were notified. Never throws. */
export async function notifyUsers(userIds: string[], payload: NotificationPayload): Promise<number> {
  const unique = [...new Set(userIds)];
  if (unique.length === 0) return 0;
  try {
    const title = payload.title.slice(0, 120);
    const body = payload.body.slice(0, 500);
    await query(
      `INSERT INTO notifications (user_id, type, title, body, data)
       SELECT unnest($1::uuid[]), $2, $3, $4, $5::jsonb`,
      [unique, payload.type, title, body, JSON.stringify(payload.data ?? {})],
    );
    if (payload.push !== false) void pushToUsers(unique, title, body, { type: payload.type, ...(payload.data ?? {}) });
    return unique.length;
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