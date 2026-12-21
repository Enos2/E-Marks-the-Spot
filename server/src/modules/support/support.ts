/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/support/support.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The support inbox: a member writes to the team from inside the app, the team answers from the admin panel, and the member is told. Two routers: supportRouter (/api/v1/support) and
 *   adminSupportRouter (/api/v1/admin/support, mounted before /admin).
 *
 * DETAILED EXPLANATION:
 *   MEMBER (signed in; an unverified email is allowed, because someone may need help exactly with that):
 *     POST /            {category: bug | question | safety | account | other, subject 3-120, body up to 4000}. At most 3 open tickets at a time and 5 new tickets per 24 hours.
 *     GET  /mine        the member's tickets, newest first, with status.      GET /:id   one ticket with its messages (only the owner; anyone else gets 404).
 *     POST /:id/reply   a follow-up (reopens an answered or closed ticket).    POST /:id/close   the member closes it.
 *   TEAM (adminSupportRouter): GET / (?status=open|answered|closed|all, default open; safety concerns first, then oldest first; needs reports.read), GET /:id (the conversation, the member's username only,
 *   never their email; reports.read), POST /:id/reply (needs reports.handle: the ticket becomes "answered" and the member gets an in-app notification of type system.support, always delivered),
 *   POST /:id/status {status} (reports.handle). Replies and status changes are audited (admin.support_reply, admin.support_status).
 *   A "safety" ticket is shown with a clear reminder in the app to call 999 or 112 in an emergency: the support inbox is NOT an emergency service and is read during working hours.
 *
 * CONNECTS TO: db tables support_tickets and support_messages (migration 015), lib/notify.ts, lib/business-rules.ts (text cleaning), web pages/support.page.tsx and components/admin/CommunityPanel.tsx.
 *
 * AI NOTE: Never show a member's email to support staff here. Keep the owner check in ticketThread. Texts are cleaned and length-limited.
 */
import { Router, type Request } from "express";
import { z } from "zod";
import { query, withTransaction } from "../../db/database";
import { cleanLine, cleanText } from "../../lib/business-rules";
import { notifyUser } from "../../lib/notify";
import { HttpError, asyncHandler, recordAudit, requireAdmin, requireAuth, requirePermission, validate, writeLimiter } from "../../middleware/security-middleware";

export const supportRouter = Router();
export const adminSupportRouter = Router();

export const TICKET_CATEGORIES = ["bug", "question", "safety", "account", "other"] as const;
export type TicketCategory = (typeof TICKET_CATEGORIES)[number];
export type TicketStatus = "open" | "answered" | "closed";

const MAX_OPEN = 3;
const MAX_PER_DAY = 5;

const getParams = <T>(req: Request): T => req.params as unknown as T;
const getBody = <T>(req: Request): T => req.body as unknown as T;
const getQuery = <T>(req: Request): T => req.query as unknown as T;

export interface TicketView {
  id: string;
  category: TicketCategory;
  subject: string;
  status: TicketStatus;
  createdAt: string;
  updatedAt: string;
}

interface TicketRow {
  id: string;
  category: TicketCategory;
  subject: string;
  status: TicketStatus;
  created_at: Date;
  updated_at: Date;
}

const toView = (r: TicketRow): TicketView => ({ id: r.id, category: r.category, subject: r.subject, status: r.status, createdAt: new Date(r.created_at).toISOString(), updatedAt: new Date(r.updated_at).toISOString() });

/* ------------------------------------------------------------------ */
/* Functions (exported for the tests)                                   */
/* ------------------------------------------------------------------ */

export async function createTicket(userId: string, input: { category: TicketCategory; subject: string; body: string }): Promise<string> {
  const subject = cleanLine(input.subject, 120);
  const body = cleanText(input.body, 4000);
  if (subject.length < 3 || body.length < 1) throw new HttpError(400, "Please write a subject and a message.", "validation");

  const counts = await query<{ open: number; today: number }>(
    `SELECT (SELECT count(*)::int FROM support_tickets WHERE user_id = $1 AND status <> 'closed') AS open,
            (SELECT count(*)::int FROM support_tickets WHERE user_id = $1 AND created_at > now() - interval '24 hours') AS today`,
    [userId],
  );
  if ((counts.rows[0]?.open ?? 0) >= MAX_OPEN) throw new HttpError(400, `You already have ${MAX_OPEN} open messages. Please wait for an answer or close one first.`, "limit_reached");
  if ((counts.rows[0]?.today ?? 0) >= MAX_PER_DAY) throw new HttpError(429, "You have sent several messages today. Please try again tomorrow.", "rate_limited");

  return withTransaction(async (client) => {
    const ticket = await client.query<{ id: string }>("INSERT INTO support_tickets (user_id, category, subject) VALUES ($1, $2, $3) RETURNING id", [userId, input.category, subject]);
    const id = ticket.rows[0]!.id;
    await client.query("INSERT INTO support_messages (ticket_id, author_kind, author_id, body) VALUES ($1, 'member', $2, $3)", [id, userId, body]);
    return id;
  });
}

export async function memberTickets(userId: string): Promise<TicketView[]> {
  const result = await query<TicketRow>("SELECT id, category, subject, status, created_at, updated_at FROM support_tickets WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 50", [userId]);
  return result.rows.map(toView);
}

export interface ThreadMessage {
  id: string;
  authorKind: "member" | "staff";
  body: string;
  createdAt: string;
}

/** The ticket and its messages. With a userId only the owner gets it (anyone else gets null). Without a userId (team use) any ticket is returned. */
export async function ticketThread(ticketId: string, userId: string | null): Promise<{ ticket: TicketView & { username?: string }; messages: ThreadMessage[] } | null> {
  const found = await query<TicketRow & { username: string }>(
    `SELECT t.id, t.category, t.subject, t.status, t.created_at, t.updated_at, u.username::text AS username
       FROM support_tickets t JOIN users u ON u.id = t.user_id WHERE t.id = $1::uuid AND ($2::uuid IS NULL OR t.user_id = $2::uuid)`,
    [ticketId, userId],
  );
  const row = found.rows[0];
  if (!row) return null;
  const messages = await query<{ id: string; author_kind: "member" | "staff"; body: string; created_at: Date }>("SELECT id::text AS id, author_kind, body, created_at FROM support_messages WHERE ticket_id = $1::uuid ORDER BY created_at, id", [ticketId]);
  return {
    ticket: { ...toView(row), ...(userId === null ? { username: row.username } : {}) },
    messages: messages.rows.map((m) => ({ id: m.id, authorKind: m.author_kind, body: m.body, createdAt: new Date(m.created_at).toISOString() })),
  };
}

export async function memberReply(userId: string, ticketId: string, rawBody: string): Promise<void> {
  const body = cleanText(rawBody, 4000);
  if (!body) throw new HttpError(400, "Please write a message.", "validation");
  await withTransaction(async (client) => {
    const own = await client.query("SELECT 1 FROM support_tickets WHERE id = $1::uuid AND user_id = $2::uuid FOR UPDATE", [ticketId, userId]);
    if (!own.rowCount) throw new HttpError(404, "Message not found.", "not_found");
    await client.query("INSERT INTO support_messages (ticket_id, author_kind, author_id, body) VALUES ($1::uuid, 'member', $2::uuid, $3)", [ticketId, userId, body]);
    await client.query("UPDATE support_tickets SET status = 'open' WHERE id = $1::uuid", [ticketId]);
  });
}

export async function staffReply(staffId: string, ticketId: string, rawBody: string): Promise<void> {
  const body = cleanText(rawBody, 4000);
  if (!body) throw new HttpError(400, "Please write a reply.", "validation");
  const owner = await withTransaction(async (client) => {
    const ticket = await client.query<{ user_id: string; subject: string }>("SELECT user_id, subject FROM support_tickets WHERE id = $1::uuid FOR UPDATE", [ticketId]);
    const row = ticket.rows[0];
    if (!row) throw new HttpError(404, "Message not found.", "not_found");
    await client.query("INSERT INTO support_messages (ticket_id, author_kind, author_id, body) VALUES ($1::uuid, 'staff', $2::uuid, $3)", [ticketId, staffId, body]);
    await client.query("UPDATE support_tickets SET status = 'answered', last_staff_reply_at = now() WHERE id = $1::uuid", [ticketId]);
    return row;
  });
  await notifyUser(owner.user_id, { type: "system.support", title: "We replied to your message", body: owner.subject, data: { ticketId }, push: true });
}

export async function setTicketStatus(ticketId: string, status: TicketStatus, userId: string | null): Promise<boolean> {
  const result = await query("UPDATE support_tickets SET status = $2 WHERE id = $1::uuid AND ($3::uuid IS NULL OR user_id = $3::uuid)", [ticketId, status, userId]);
  return (result.rowCount ?? 0) > 0;
}

export async function adminTickets(status: TicketStatus | "all") {
  const result = await query<TicketRow & { username: string; messages: number }>(
    `SELECT t.id, t.category, t.subject, t.status, t.created_at, t.updated_at, u.username::text AS username,
            (SELECT count(*)::int FROM support_messages m WHERE m.ticket_id = t.id) AS messages
       FROM support_tickets t JOIN users u ON u.id = t.user_id
      WHERE ($1::text = 'all' OR t.status = $1)
      ORDER BY (t.category = 'safety') DESC, t.updated_at ASC LIMIT 100`,
    [status],
  );
  return result.rows.map((r) => ({ ...toView(r), username: r.username, messages: r.messages }));
}

/* ------------------------------------------------------------------ */
/* Member routes                                                        */
/* ------------------------------------------------------------------ */

const idParams = z.object({ id: z.string().uuid() });
const createBody = z.object({ category: z.enum(TICKET_CATEGORIES), subject: z.string().trim().min(3).max(120), body: z.string().trim().min(1).max(4000) }).strict();
const replyBody = z.object({ body: z.string().trim().min(1).max(4000) }).strict();

supportRouter.post(
  "/",
  requireAuth,
  writeLimiter,
  validate(createBody),
  asyncHandler(async (req, res) => {
    const id = await createTicket(req.auth!.userId, getBody<z.infer<typeof createBody>>(req));
    res.status(201).json({ id, message: "Thank you. We have your message and will answer as soon as we can." });
  }),
);

supportRouter.get(
  "/mine",
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json({ items: await memberTickets(req.auth!.userId) });
  }),
);

supportRouter.get(
  "/:id",
  requireAuth,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const thread = await ticketThread(getParams<z.infer<typeof idParams>>(req).id, req.auth!.userId);
    if (!thread) throw new HttpError(404, "Message not found.", "not_found");
    res.json(thread);
  }),
);

supportRouter.post(
  "/:id/reply",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  validate(replyBody),
  asyncHandler(async (req, res) => {
    await memberReply(req.auth!.userId, getParams<z.infer<typeof idParams>>(req).id, getBody<z.infer<typeof replyBody>>(req).body);
    res.json({ sent: true });
  }),
);

supportRouter.post(
  "/:id/close",
  requireAuth,
  writeLimiter,
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    if (!(await setTicketStatus(getParams<z.infer<typeof idParams>>(req).id, "closed", req.auth!.userId))) throw new HttpError(404, "Message not found.", "not_found");
    res.json({ closed: true });
  }),
);

/* ------------------------------------------------------------------ */
/* Team routes                                                          */
/* ------------------------------------------------------------------ */

adminSupportRouter.use(requireAuth, requireAdmin);

const listQuery = z.object({ status: z.enum(["open", "answered", "closed", "all"]).default("open") });
const statusBody = z.object({ status: z.enum(["open", "answered", "closed"]) }).strict();

adminSupportRouter.get(
  "/",
  requirePermission("reports.read"),
  validate(listQuery, "query"),
  asyncHandler(async (req, res) => {
    res.json({ items: await adminTickets(getQuery<z.infer<typeof listQuery>>(req).status) });
  }),
);

adminSupportRouter.get(
  "/:id",
  requirePermission("reports.read"),
  validate(idParams, "params"),
  asyncHandler(async (req, res) => {
    const thread = await ticketThread(getParams<z.infer<typeof idParams>>(req).id, null);
    if (!thread) throw new HttpError(404, "Message not found.", "not_found");
    res.json(thread);
  }),
);

adminSupportRouter.post(
  "/:id/reply",
  requirePermission("reports.handle"),
  writeLimiter,
  validate(idParams, "params"),
  validate(replyBody),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    await staffReply(req.auth!.userId, id, getBody<z.infer<typeof replyBody>>(req).body);
    await recordAudit(req, { action: "admin.support_reply", targetType: "support_ticket", targetId: id, metadata: {} });
    res.json({ sent: true });
  }),
);

adminSupportRouter.post(
  "/:id/status",
  requirePermission("reports.handle"),
  writeLimiter,
  validate(idParams, "params"),
  validate(statusBody),
  asyncHandler(async (req, res) => {
    const { id } = getParams<z.infer<typeof idParams>>(req);
    const { status } = getBody<z.infer<typeof statusBody>>(req);
    if (!(await setTicketStatus(id, status, null))) throw new HttpError(404, "Message not found.", "not_found");
    await recordAudit(req, { action: "admin.support_status", targetType: "support_ticket", targetId: id, metadata: { status } });
    res.json({ status });
  }),
);

// File: server/src/modules/support/support.ts
// End of file