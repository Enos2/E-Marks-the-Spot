/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/help/help.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The "I am lost / I need help" system. One tap sends an alert to the person's trusted contacts and to opted-in helpers nearby
 *   (and to the hunt organisers if it happens during a treasure hunt). Mounted at /api/v1/help.
 *
 * DETAILED EXPLANATION:
 *   KINDS: lost, directions (just need guidance), medical, safety.
 *   WHAT HAPPENS WHEN SOMEONE SENDS AN ALERT (POST /requests):
 *     1. The server returns the EMERGENCY NUMBERS immediately (999, 112, Kenya Red Cross 1199 ...) plus short calm advice for that kind of
 *        alert. For a medical emergency the apps must show "call 999 / 112" FIRST: this app does not replace the emergency services.
 *     2. TIER 1 - TRUSTED CONTACTS (people the user listed in Profile > Emergency contacts): contacts with an app account get an
 *        in-app alert and a push message; contacts with an email get an email with a map link; contacts with only a phone number are
 *        returned to the app so it can offer "call / send SMS" buttons (the server has no SMS provider).
 *        Contacts see the EXACT location straight away, because the user chose them.
 *     3. TIER 2 - NEARBY HELPERS: only people who switched on "helper mode" (OFF by default) and whose last location (shared in the last
 *        30 minutes) is within their own chosen radius are notified (max 25, trained first-aiders first for medical alerts).
 *        Helpers see only an APPROXIMATE position (a fixed 150-400 m shift) and no name. The EXACT position is revealed to a helper
 *        only after the person in need ACCEPTS that helper's offer (POST /requests/:id/responses/:responderId/accept).
 *     4. HUNTS: if the alert is linked to a hunt the person is playing, the hunt's organisers are alerted too.
 *   ABUSE PROTECTION: one open alert at a time, a short cooldown between alerts, at most 10 alerts per 24 hours, helpers cannot see requests
 *   from people who blocked them, requests stop being visible to helpers after 6 hours, and admins with the help.view permission can review
 *   alerts (every detailed view is written to the audit log).
 *   ENDPOINTS
 *     GET /numbers                      emergency numbers and advice (no sign-in needed, works when the user is stressed)
 *     POST /requests                    send an alert           GET /requests/mine   my alerts
 *     GET /requests/:id                 details for the person, their contacts and helpers who responded
 *     POST /requests/:id/location       refresh the live location (at most every 5 seconds)
 *     POST /requests/:id/cancel | /resolve     end the alert (helpers who responded are told)
 *     GET /nearby                       helpers: open alerts near me      POST /requests/:id/respond   offer help (message, ETA)
 *     POST /requests/:id/responses/:responderId/accept    the person accepts a helper -> that helper sees the exact location
 *     GET /contacts/alerts              alerts from people who listed ME as an emergency contact
 *
 * CONNECTS TO: modules/users (contacts, helper profile), lib/notify, lib/mailer, lib/geo, security-core (decryptField).
 *
 * AI NOTE: NEVER put coordinates or names of the person in a push notification. Never show exact coordinates to a helper who has not
 *          been accepted. Never log phone numbers or email addresses. Keep the emergency numbers current (verify them yearly).
 */
import { Router, type Request } from "express";
import { z } from "zod";
import { env } from "../../config/config";
import { query } from "../../db/database";
import { HttpError, asyncHandler, optionalAuth, recordAudit, requireAuth, validate, writeLimiter } from "../../middleware/security-middleware";
import { decryptField, sanitizeUserText } from "../../security/security-core";
import { coordinateSchema, roundCoord, stableFuzz } from "../../lib/geo";
import { sendHelpAlertEmail } from "../../lib/mailer";
import { notifyUser, notifyUsers } from "../../lib/notify";
import { isBlockedEitherWay } from "../../lib/visibility";

export const helpRouter = Router();

const getParams = <T>(req: Request): T => req.params as unknown as T;

const MAX_REQUESTS_PER_DAY = 10;

/** Kenya emergency numbers. Verify periodically: numbers can change. */
export const EMERGENCY_NUMBERS = [
  { label: "Police and general emergency", number: "999" },
  { label: "General emergency (any mobile network)", number: "112" },
  { label: "Kenya Red Cross emergency line", number: "1199" },
  { label: "Child helpline", number: "116" },
  { label: "Gender violence helpline", number: "1195" },
];

const ADVICE: Record<string, string[]> = {
  lost: [
    "Stay calm. If it is safe, stay where you are so people can find you.",
    "Save your phone battery: lower the screen brightness and close other apps.",
    "If it is getting dark, the weather is turning, or you feel in danger, call 999 or 112.",
  ],
  directions: [
    "Look for a landmark, a road, a river or a building you can describe to a helper.",
    "Do not walk into unfamiliar or unsafe areas just to find a signal.",
    "If you feel unsafe at any point, call 999 or 112.",
  ],
  medical: [
    "If anyone is seriously hurt or unwell, call 999 or 112 RIGHT NOW. Do not wait for the app.",
    "Stay with the person and keep them as comfortable and safe as you can.",
    "Nearby helpers have been alerted, but they are volunteers and may not be trained.",
  ],
  safety: [
    "If you are in danger, move to a safe, public place and call 999 or 112.",
    "Share your location with someone you trust. Your emergency contacts were alerted.",
    "You do not have to handle this alone.",
  ],
};

const KIND_LABEL: Record<string, string> = { lost: "lost", directions: "directions", medical: "medical", safety: "safety" };

/* ------------------------------------------------------------------ */
/* Schemas                                                              */
/* ------------------------------------------------------------------ */

const kindEnum = z.enum(["lost", "directions", "medical", "safety"]);
const idParams = z.object({ id: z.string().uuid() });
const responderParams = z.object({ id: z.string().uuid(), responderId: z.string().uuid() });

const createRequestSchema = z
  .object({
    kind: kindEnum,
    message: z.string().trim().max(500).optional(),
    location: coordinateSchema,
    huntId: z.string().uuid().optional(),
  })
  .strict();

const locationSchema = coordinateSchema;
const respondSchema = z
  .object({ message: z.string().trim().max(500).optional(), etaMinutes: z.number().int().min(0).max(600).optional() })
  .strict();
const resolveSchema = z.object({ note: z.string().trim().max(300).optional() }).strict();

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */

type ViewerRole = "requester" | "contact" | "responder" | "helper";

interface RequestRow {
  id: string;
  requester_id: string;
  requester_name: string;
  kind: string;
  message: string | null;
  lat: number;
  lng: number;
  accuracy_m: number | null;
  status: string;
  hunt_id: string | null;
  created_at: Date;
  resolved_at: Date | null;
  last_location_at: Date;
  recent: boolean;
  is_contact: boolean;
  i_responded: boolean;
  my_accepted: boolean | null;
  is_nearby_helper: boolean;
}

function distanceLabel(meters: number): string {
  if (meters < 500) return "under 500 m away";
  if (meters < 1000) return "about 500 m - 1 km away";
  if (meters < 2000) return "about 1 - 2 km away";
  if (meters < 5000) return "about 2 - 5 km away";
  return "more than 5 km away";
}

async function loadForViewer(id: string, viewerId: string): Promise<{ row: RequestRow; role: ViewerRole }> {
  const result = await query<RequestRow>(
    `SELECT r.id, r.requester_id, ru.display_name AS requester_name, r.kind, r.message,
            ST_Y(r.location::geometry) AS lat, ST_X(r.location::geometry) AS lng, r.accuracy_m, r.status, r.hunt_id,
            r.created_at, r.resolved_at, r.last_location_at, (r.created_at > now() - interval '6 hours') AS recent,
            EXISTS (SELECT 1 FROM emergency_contacts ec WHERE ec.user_id = r.requester_id AND ec.linked_user_id = $2 AND r.kind = ANY(ec.notify_kinds)) AS is_contact,
            EXISTS (SELECT 1 FROM help_responses hr WHERE hr.request_id = r.id AND hr.responder_id = $2) AS i_responded,
            (SELECT (hr.accepted_at IS NOT NULL) FROM help_responses hr WHERE hr.request_id = r.id AND hr.responder_id = $2) AS my_accepted,
            EXISTS (SELECT 1 FROM helper_profiles hp WHERE hp.user_id = $2 AND hp.enabled AND hp.last_location IS NOT NULL
                      AND hp.last_seen_at > now() - interval '30 minutes' AND ST_DWithin(hp.last_location, r.location, hp.radius_m)) AS is_nearby_helper
       FROM help_requests r JOIN users ru ON ru.id = r.requester_id
      WHERE r.id = $1`,
    [id, viewerId],
  );
  const row = result.rows[0];
  if (!row) throw new HttpError(404, "Alert not found.", "not_found");

  let role: ViewerRole | null = null;
  if (row.requester_id === viewerId) role = "requester";
  else if (await isBlockedEitherWay(row.requester_id, viewerId)) role = null;
  else if (row.is_contact) role = "contact";
  else if (row.i_responded) role = "responder";
  else if (row.is_nearby_helper && row.recent && (row.status === "open" || row.status === "acknowledged")) role = "helper";

  if (!role) throw new HttpError(404, "Alert not found.", "not_found");
  return { row, role };
}

function serializeRequest(row: RequestRow, role: ViewerRole) {
  const exact = role === "requester" || role === "contact" || row.my_accepted === true;
  const point = exact ? { lat: row.lat, lng: row.lng } : stableFuzz(row.lat, row.lng, `help:${row.id}`);
  return {
    id: row.id,
    kind: row.kind,
    message: row.message,
    status: row.status,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
    locationUpdatedAt: row.last_location_at,
    huntId: role === "requester" ? row.hunt_id : null,
    person: role === "requester" || role === "contact" || row.my_accepted === true ? { displayName: row.requester_name } : null,
    location: { lat: roundCoord(point.lat), lng: roundCoord(point.lng), approximate: !exact },
    accuracyM: exact ? row.accuracy_m : null,
    yourRole: role,
    medical: row.kind === "medical",
  };
}

/* ------------------------------------------------------------------ */
/* Public information                                                   */
/* ------------------------------------------------------------------ */

helpRouter.get("/numbers", optionalAuth, (_req, res) => {
  res.json({
    emergencyNumbers: EMERGENCY_NUMBERS,
    advice: ADVICE,
    notice: "E Marks the Spot does NOT replace the emergency services. In a serious emergency, call 999 or 112 first.",
  });
});

/* ------------------------------------------------------------------ */
/* Static routes first                                                  */
/* ------------------------------------------------------------------ */

helpRouter.get(
  "/requests/mine",
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = await query(
      `SELECT r.id, r.kind, r.status, r.message, r.notified_contacts, r.notified_helpers, r.created_at, r.resolved_at,
              (SELECT count(*)::int FROM help_responses x WHERE x.request_id = r.id) AS responses
         FROM help_requests r WHERE r.requester_id = $1 ORDER BY r.created_at DESC LIMIT 20`,
      [req.auth!.userId],
    );
    res.json({
      items: result.rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        status: r.status,
        message: r.message,
        notifiedContacts: r.notified_contacts,
        notifiedHelpers: r.notified_helpers,
        responses: r.responses,
        createdAt: r.created_at,
        resolvedAt: r.resolved_at,
      })),
    });
  }),
);

helpRouter.get(
  "/nearby",
  requireAuth,
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const profile = await query<{ enabled: boolean; fresh: boolean }>(
      `SELECT enabled, (last_location IS NOT NULL AND last_seen_at > now() - interval '30 minutes') AS fresh FROM helper_profiles WHERE user_id = $1`,
      [me],
    );
    const hp = profile.rows[0];
    if (!hp?.enabled) throw new HttpError(409, "Turn on helper mode in your profile first.", "helper_disabled");
    if (!hp.fresh) throw new HttpError(409, "Share your current location first so we can find alerts near you.", "location_stale");

    const result = await query<{
      id: string;
      kind: string;
      message: string | null;
      status: string;
      created_at: Date;
      lat: number;
      lng: number;
      distance_m: number;
      responses: number;
      i_responded: boolean;
    }>(
      `SELECT r.id, r.kind, r.message, r.status, r.created_at, ST_Y(r.location::geometry) AS lat, ST_X(r.location::geometry) AS lng,
              ST_Distance(r.location, hp.last_location) AS distance_m,
              (SELECT count(*)::int FROM help_responses x WHERE x.request_id = r.id) AS responses,
              EXISTS (SELECT 1 FROM help_responses x WHERE x.request_id = r.id AND x.responder_id = $1) AS i_responded
         FROM helper_profiles hp
         JOIN help_requests r ON r.status IN ('open', 'acknowledged') AND r.created_at > now() - interval '6 hours'
                             AND r.requester_id <> hp.user_id AND ST_DWithin(r.location, hp.last_location, hp.radius_m)
        WHERE hp.user_id = $1
          AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = $1 AND b.blocked_id = r.requester_id) OR (b.blocker_id = r.requester_id AND b.blocked_id = $1))
        ORDER BY r.created_at DESC LIMIT 20`,
      [me],
    );
    res.json({
      items: result.rows.map((r) => {
        const point = stableFuzz(r.lat, r.lng, `help:${r.id}`);
        return {
          id: r.id,
          kind: r.kind,
          medical: r.kind === "medical",
          message: r.message ? r.message.slice(0, 200) : null,
          status: r.status,
          createdAt: r.created_at,
          distance: distanceLabel(r.distance_m),
          location: { lat: roundCoord(point.lat), lng: roundCoord(point.lng), approximate: true },
          responses: r.responses,
          iResponded: r.i_responded,
        };
      }),
    });
  }),
);

helpRouter.get(
  "/contacts/alerts",
  requireAuth,
  asyncHandler(async (req, res) => {
    const result = await query(
      `SELECT r.id, r.kind, r.status, r.message, r.created_at, ru.display_name AS requester_name
         FROM help_requests r
         JOIN users ru ON ru.id = r.requester_id
         JOIN emergency_contacts ec ON ec.user_id = r.requester_id AND ec.linked_user_id = $1 AND r.kind = ANY(ec.notify_kinds)
        WHERE r.created_at > now() - interval '24 hours'
          AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_id = r.requester_id AND b.blocked_id = $1)
        ORDER BY r.created_at DESC LIMIT 20`,
      [req.auth!.userId],
    );
    res.json({
      items: result.rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        status: r.status,
        message: r.message,
        person: r.requester_name,
        createdAt: r.created_at,
      })),
    });
  }),
);

/* ------------------------------------------------------------------ */
/* Send an alert                                                        */
/* ------------------------------------------------------------------ */

helpRouter.post(
  "/requests",
  requireAuth,
  writeLimiter,
  validate(createRequestSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const b = req.body as z.infer<typeof createRequestSchema>;

    const recent = await query<{ day_count: number; open_id: string | null; last_seconds: number | null }>(
      `SELECT count(*) FILTER (WHERE created_at > now() - interval '24 hours')::int AS day_count,
              (array_agg(id) FILTER (WHERE status IN ('open', 'acknowledged') AND created_at > now() - interval '6 hours'))[1] AS open_id,
              extract(epoch FROM (now() - max(created_at)))::float8 AS last_seconds
         FROM help_requests WHERE requester_id = $1`,
      [me],
    );
    const info = recent.rows[0]!;
    if (info.open_id) {
      throw new HttpError(409, "You already have an open alert. Update it or end it first.", "request_already_open", { requestId: info.open_id });
    }
    if (info.day_count >= MAX_REQUESTS_PER_DAY) {
      throw new HttpError(429, "You have sent many alerts today. If you need help right now, call 999 or 112.", "daily_limit");
    }
    if (info.last_seconds !== null && info.last_seconds < env.HELP_COOLDOWN_SECONDS) {
      throw new HttpError(429, "Please wait a moment before sending another alert. If it is urgent, call 999 or 112.", "cooldown");
    }

    // A linked hunt must be one the person is actually playing.
    let huntTitle: string | null = null;
    if (b.huntId) {
      const hunt = await query<{ title: string }>(
        `SELECT h.title FROM hunts h JOIN hunt_members hm ON hm.hunt_id = h.id AND hm.user_id = $2 AND hm.status = 'active'
          WHERE h.id = $1 AND h.deleted_at IS NULL`,
        [b.huntId, me],
      );
      huntTitle = hunt.rows[0]?.title ?? null;
      if (!huntTitle) throw new HttpError(400, "You are not an active member of that hunt.", "validation_error");
    }

    const inserted = await query<{ id: string; created_at: Date }>(
      `INSERT INTO help_requests (requester_id, kind, message, location, accuracy_m, hunt_id)
       VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($4::float8, $5::float8), 4326)::geography, $6, $7) RETURNING id, created_at`,
      [me, b.kind, b.message ? sanitizeUserText(b.message, 500) : null, b.location.lng, b.location.lat, b.location.accuracy ?? null, b.huntId ?? null],
    );
    const requestId = inserted.rows[0]!.id;
    const me2 = await query<{ display_name: string }>("SELECT display_name FROM users WHERE id = $1", [me]);
    const myName = me2.rows[0]?.display_name ?? "Someone";

    /* ---- Tier 1: trusted contacts ---- */
    const contacts = await query<{
      name: string;
      phone_enc: string | null;
      email_enc: string | null;
      linked_user_id: string | null;
    }>("SELECT name, phone_enc, email_enc, linked_user_id FROM emergency_contacts WHERE user_id = $1 AND $2 = ANY(notify_kinds)", [me, b.kind]);

    const linkedIds = contacts.rows.map((c) => c.linked_user_id).filter((id): id is string => id !== null);
    let linkedActive: string[] = [];
    if (linkedIds.length > 0) {
      const ok = await query<{ id: string }>(
        `SELECT u.id FROM users u WHERE u.id = ANY($1::uuid[]) AND u.status = 'active'
            AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_id = u.id AND b.blocked_id = $2)`,
        [linkedIds, me],
      );
      linkedActive = ok.rows.map((r) => r.id);
    }
    await notifyUsers(linkedActive, {
      type: "help.alert",
      title: "A friend may need help",
      body: `${myName} sent a ${KIND_LABEL[b.kind]} alert. Open the app to see where they are.`,
      data: { requestId, kind: b.kind },
    });

    const phonesToReach: Array<{ name: string; phone: string }> = [];
    let emailed = 0;
    for (const contact of contacts.rows) {
      if (contact.email_enc) {
        emailed++;
        void sendHelpAlertEmail(decryptField(contact.email_enc), myName, KIND_LABEL[b.kind] ?? b.kind, b.location.lat, b.location.lng);
      }
      if (contact.phone_enc) phonesToReach.push({ name: contact.name, phone: decryptField(contact.phone_enc) });
    }
    const contactsNotified = linkedActive.length + emailed;

    /* ---- Tier 2: nearby helpers (opted in, fresh location, own radius) ---- */
    const helperRows = await query<{ user_id: string }>(
      `SELECT hp.user_id
         FROM helper_profiles hp JOIN users u ON u.id = hp.user_id AND u.status = 'active'
        WHERE hp.enabled AND hp.last_location IS NOT NULL AND hp.last_seen_at > now() - interval '30 minutes' AND hp.user_id <> $1
          AND ST_DWithin(hp.last_location, ST_SetSRID(ST_MakePoint($2::float8, $3::float8), 4326)::geography, LEAST(hp.radius_m, $4::int))
          AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = $1 AND b.blocked_id = hp.user_id) OR (b.blocker_id = hp.user_id AND b.blocked_id = $1))
        ORDER BY (hp.medical_trained AND $5 = 'medical') DESC,
                 ST_Distance(hp.last_location, ST_SetSRID(ST_MakePoint($2::float8, $3::float8), 4326)::geography)
        LIMIT 25`,
      [me, b.location.lng, b.location.lat, env.HELP_NEARBY_RADIUS_M, b.kind],
    );
    const helperIds = helperRows.rows.map((r) => r.user_id).filter((id) => !linkedActive.includes(id));
    await notifyUsers(helperIds, {
      type: "help.nearby",
      title: b.kind === "medical" ? "Someone nearby may need medical help" : "Someone nearby needs help",
      body: "A person near you sent an alert. Open the app to see how you can help.",
      data: { requestId, kind: b.kind },
    });

    /* ---- Hunt organisers ---- */
    if (b.huntId && huntTitle) {
      const managers = await query<{ user_id: string }>(
        "SELECT user_id FROM hunt_members WHERE hunt_id = $1 AND status = 'active' AND role IN ('owner', 'organizer') AND user_id <> $2",
        [b.huntId, me],
      );
      await notifyUsers(managers.rows.map((m) => m.user_id).filter((id) => !linkedActive.includes(id)), {
        type: "hunt.help",
        title: "A player needs help",
        body: `${myName} sent a ${KIND_LABEL[b.kind]} alert during "${huntTitle}".`,
        data: { requestId, huntId: b.huntId },
      });
    }

    await query("UPDATE help_requests SET notified_contacts = $2, notified_helpers = $3 WHERE id = $1", [requestId, contactsNotified, helperIds.length]);
    await recordAudit(req, { action: "help.request_created", targetType: "help_request", targetId: requestId, metadata: { kind: b.kind } });

    res.status(201).json({
      request: { id: requestId, kind: b.kind, status: "open", createdAt: inserted.rows[0]!.created_at },
      emergencyNumbers: EMERGENCY_NUMBERS,
      advice: ADVICE[b.kind],
      notified: { contacts: contactsNotified, helpers: helperIds.length },
      contactsToReach: phonesToReach,
    });
  }),
);

/* ------------------------------------------------------------------ */
/* One alert                                                            */
/* ------------------------------------------------------------------ */

helpRouter.get(
  "/requests/:id",
  requireAuth,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const { row, role } = await loadForViewer(id, me);

    let responses: unknown[] = [];
    if (role === "requester") {
      const list = await query<{
        responder_id: string;
        display_name: string;
        username: string;
        avatar_url: string | null;
        message: string | null;
        eta_minutes: number | null;
        accepted_at: Date | null;
        created_at: Date;
        medical_trained: boolean | null;
      }>(
        `SELECT hr.responder_id, u.display_name, u.username, u.avatar_url, hr.message, hr.eta_minutes, hr.accepted_at, hr.created_at,
                hp.medical_trained
           FROM help_responses hr JOIN users u ON u.id = hr.responder_id LEFT JOIN helper_profiles hp ON hp.user_id = hr.responder_id
          WHERE hr.request_id = $1 ORDER BY hr.created_at`,
        [id],
      );
      responses = list.rows.map((r) => ({
        responderId: r.responder_id,
        displayName: r.display_name,
        username: r.username,
        avatarUrl: r.avatar_url,
        message: r.message,
        etaMinutes: r.eta_minutes,
        accepted: r.accepted_at !== null,
        medicalTrained: r.medical_trained ?? false,
        createdAt: r.created_at,
      }));
    }
    res.json({ request: serializeRequest(row, role), responses, emergencyNumbers: EMERGENCY_NUMBERS });
  }),
);

helpRouter.post(
  "/requests/:id/location",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  validate(locationSchema),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const b = req.body as z.infer<typeof locationSchema>;
    const result = await query(
      `UPDATE help_requests
          SET location = ST_SetSRID(ST_MakePoint($3::float8, $4::float8), 4326)::geography, accuracy_m = $5, last_location_at = now()
        WHERE id = $1 AND requester_id = $2 AND status IN ('open', 'acknowledged') AND last_location_at < now() - interval '5 seconds'`,
      [id, req.auth!.userId, b.lng, b.lat, b.accuracy ?? null],
    );
    res.json({ updated: (result.rowCount ?? 0) > 0 });
  }),
);

async function endRequest(req: Request, res: import("express").Response, status: "cancelled" | "resolved", note?: string): Promise<void> {
  const me = req.auth!.userId;
  const { id } = getParams<z.infer<typeof idParams>>(req);
  const result = await query(
    "UPDATE help_requests SET status = $3, resolved_at = now() WHERE id = $1 AND requester_id = $2 AND status IN ('open', 'acknowledged')",
    [id, me, status],
  );
  if (!result.rowCount) throw new HttpError(404, "No open alert found.", "not_found");

  const responders = await query<{ responder_id: string }>("SELECT responder_id FROM help_responses WHERE request_id = $1", [id]);
  await notifyUsers(responders.rows.map((r) => r.responder_id), {
    type: "help.resolved",
    title: status === "resolved" ? "They are safe" : "Alert ended",
    body: note ? sanitizeUserText(note, 200) : "The person ended their alert. Thank you for being ready to help.",
    data: { requestId: id },
    push: true,
  });
  await recordAudit(req, { action: `help.request_${status}`, targetType: "help_request", targetId: id });
  res.json({ status });
}

helpRouter.post(
  "/requests/:id/cancel",
  requireAuth,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    await endRequest(req, res, "cancelled");
  }),
);

helpRouter.post(
  "/requests/:id/resolve",
  requireAuth,
  validate(idParams, "params"),
  validate(resolveSchema),
  asyncHandler(async (req, res) => {
    await endRequest(req, res, "resolved", (req.body as z.infer<typeof resolveSchema>).note);
  }),
);

/* ------------------------------------------------------------------ */
/* Helpers respond; the person accepts                                  */
/* ------------------------------------------------------------------ */

helpRouter.post(
  "/requests/:id/respond",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  validate(respondSchema),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const b = req.body as z.infer<typeof respondSchema>;
    const { row, role } = await loadForViewer(id, me);

    if (role === "requester") throw new HttpError(400, "You cannot respond to your own alert.", "validation_error");
    if (row.status !== "open" && row.status !== "acknowledged") throw new HttpError(409, "This alert has ended.", "request_closed");

    await query(
      `INSERT INTO help_responses (request_id, responder_id, message, eta_minutes) VALUES ($1, $2, $3, $4)
       ON CONFLICT (request_id, responder_id) DO UPDATE SET message = EXCLUDED.message, eta_minutes = EXCLUDED.eta_minutes`,
      [id, me, b.message ? sanitizeUserText(b.message, 500) : null, b.etaMinutes ?? null],
    );
    await query("UPDATE help_requests SET status = 'acknowledged' WHERE id = $1 AND status = 'open'", [id]);

    const name = (await query<{ display_name: string }>("SELECT display_name FROM users WHERE id = $1", [me])).rows[0]?.display_name ?? "Someone";
    await notifyUser(row.requester_id, {
      type: "help.response",
      title: "Someone wants to help",
      body: `${name} offered to help${b.etaMinutes !== undefined ? ` (about ${b.etaMinutes} min away)` : ""}. Open the app to accept.`,
      data: { requestId: id, responderId: me },
    });

    // Contacts already see the exact position; other helpers only an approximate one until they are accepted.
    const view = await loadForViewer(id, me);
    res.status(201).json({ ok: true, request: serializeRequest(view.row, view.role) });
  }),
);

helpRouter.post(
  "/requests/:id/responses/:responderId/accept",
  requireAuth,
  validate(responderParams, "params"),
  asyncHandler(async (req, res) => {
    const me = req.auth!.userId;
    const { id, responderId } = getParams<z.infer<typeof responderParams>>(req);

    const result = await query(
      `UPDATE help_responses hr SET accepted_at = COALESCE(hr.accepted_at, now())
         FROM help_requests r
        WHERE hr.request_id = r.id AND r.id = $1 AND r.requester_id = $2 AND r.status IN ('open', 'acknowledged') AND hr.responder_id = $3`,
      [id, me, responderId],
    );
    if (!result.rowCount) throw new HttpError(404, "Offer not found.", "not_found");

    await notifyUser(responderId, {
      type: "help.accepted",
      title: "Your offer was accepted",
      body: "Open the alert to see the exact location and go to them if it is safe.",
      data: { requestId: id },
    });
    await recordAudit(req, { action: "help.responder_accepted", targetType: "help_request", targetId: id, metadata: { responderId } });
    res.json({ ok: true });
  }),
);

// File: server/src/modules/help/help.ts
// End of file