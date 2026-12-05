/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/preferences/preferences.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   A member's account preferences: the chosen website theme and which notifications they want. Mounted at /api/v1/preferences.
 *
 * DETAILED EXPLANATION:
 *   GET   /   returns {preferences: {theme, pushEnabled, notifications: {likes, comments, reshares, follows, hunts}}}. A member who never changed anything gets the defaults
 *             (theme null, everything on).
 *   PATCH /   changes any subset of those fields. Only the fields sent are changed; the row is created on first use.
 *               theme          text such as "midnight" or "auto", or null to forget the choice. The server checks only the SHAPE (letters, digits, dashes; up to 30 characters).
 *               pushEnabled    false = notifications stay in the app but no push message is sent to the phone.
 *               notifications  {likes, comments, reshares, follows, hunts}: true/false each.
 *   Help alerts, "I am lost" responses, moderation notices and admin messages cannot be switched off (see lib/notify.ts).
 *   The website's ThemeSync component reads the theme after sign-in and saves it when the member changes it, so the look follows the member to every device.
 *
 * CONNECTS TO: db table user_preferences (migration 005), lib/notify.ts (reads the notification switches), web/src/components/ThemeSync.tsx.
 *
 * AI NOTE: Column names put into SQL come ONLY from the fixed COLUMN_FOR map below; never from the request. Values are always parameters.
 */
import { Router, type Request } from "express";
import { z } from "zod";
import { query } from "../../db/database";
import { asyncHandler, requireAuth, validate, writeLimiter } from "../../middleware/security-middleware";

export const preferencesRouter = Router();

const getBody = <T>(req: Request): T => req.body as unknown as T;

const notificationsSchema = z
  .object({
    likes: z.boolean().optional(),
    comments: z.boolean().optional(),
    reshares: z.boolean().optional(),
    follows: z.boolean().optional(),
    hunts: z.boolean().optional(),
  })
  .strict();

const patchSchema = z
  .object({
    theme: z
      .string()
      .regex(/^[a-z0-9-]{1,30}$/, "Invalid theme.")
      .nullable()
      .optional(),
    pushEnabled: z.boolean().optional(),
    notifications: notificationsSchema.optional(),
  })
  .strict();

/** The ONLY column names that may appear in SQL built below. */
const COLUMN_FOR: Record<keyof z.infer<typeof notificationsSchema>, string> = {
  likes: "notify_likes",
  comments: "notify_comments",
  reshares: "notify_reshares",
  follows: "notify_follows",
  hunts: "notify_hunts",
};

interface PreferenceRow {
  theme: string | null;
  push_enabled: boolean;
  notify_likes: boolean;
  notify_comments: boolean;
  notify_reshares: boolean;
  notify_follows: boolean;
  notify_hunts: boolean;
}

async function loadPreferences(userId: string) {
  const result = await query<PreferenceRow>(
    `SELECT theme, push_enabled, notify_likes, notify_comments, notify_reshares, notify_follows, notify_hunts
       FROM user_preferences WHERE user_id = $1`,
    [userId],
  );
  const row = result.rows[0];
  return {
    theme: row?.theme ?? null,
    pushEnabled: row?.push_enabled ?? true,
    notifications: {
      likes: row?.notify_likes ?? true,
      comments: row?.notify_comments ?? true,
      reshares: row?.notify_reshares ?? true,
      follows: row?.notify_follows ?? true,
      hunts: row?.notify_hunts ?? true,
    },
  };
}

preferencesRouter.get(
  "/",
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json({ preferences: await loadPreferences(req.auth!.userId) });
  }),
);

preferencesRouter.patch(
  "/",
  requireAuth,
  writeLimiter,
  validate(patchSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const body = getBody<z.infer<typeof patchSchema>>(req);

    const sets: string[] = [];
    const params: unknown[] = [me];
    if (body.theme !== undefined) {
      params.push(body.theme);
      sets.push(`theme = $${params.length}`);
    }
    if (body.pushEnabled !== undefined) {
      params.push(body.pushEnabled);
      sets.push(`push_enabled = $${params.length}`);
    }
    for (const [key, value] of Object.entries(body.notifications ?? {})) {
      const column = COLUMN_FOR[key as keyof typeof COLUMN_FOR];
      if (column && typeof value === "boolean") {
        params.push(value);
        sets.push(`${column} = $${params.length}`);
      }
    }

    await query("INSERT INTO user_preferences (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING", [me]);
    if (sets.length > 0) await query(`UPDATE user_preferences SET ${sets.join(", ")} WHERE user_id = $1`, params);

    res.json({ preferences: await loadPreferences(me) });
  }),
);

// File: server/src/modules/preferences/preferences.ts
// End of file