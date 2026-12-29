/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/lib/error-capture.ts
 * STATUS: UPDATED FILE - adds captureClientError(): crash reports from the WEBSITE (a blank-screen bug, a script error) are stored in the same error tracker, named "Web: ...", with the page as a pattern.
 *
 * PURPOSE:
 *   A small built-in error tracker: unexpected server errors AND website crashes are grouped, counted and stored so the team can see what is going wrong, without any outside service.
 *
 * DETAILED EXPLANATION:
 *   WHAT IS CAPTURED: only UNEXPECTED errors (status 500 or no status) on the server. Normal "client" errors such as wrong input (400), not signed in (401), not allowed (403), not found (404) or too many
 *   requests (429) are NOT captured. Errors also reach the normal server log as before. From the WEBSITE: crashes while drawing a page, script errors and unhandled promise failures, sent by the page
 *   itself to POST /api/v1/client-errors (modules/client-errors/client-errors.ts).
 *   GROUPING: errors are grouped by a fingerprint of their type, their message with numbers and ids replaced by "#", and the first code location of the stack (file and line); website crashes by their
 *   type, message and page pattern. The same bug happening 500 times is ONE row with occurrences = 500. If a "resolved" error happens again it is reopened.
 *   PRIVACY (pure functions, unit-tested): scrubMessage() removes email addresses, tokens (JWT-like and "bearer ..."), database addresses, secrets written as key=value, URL query strings and
 *   long numbers, and cuts the text to 300 characters. NOTHING else is stored: no request body, no address (IP), no member id. The route is the PATTERN (for the server "POST /api/v1/marks/:id", for the
 *   website "WEB /marks/:id" from lib/page-pattern.ts), plus the server's own request id for server errors.
 *   SAFETY VALVE: at most 60 captures a minute per server; more are dropped so a failing database cannot be flooded with error rows (and nobody can flood it with fake website crashes).
 *   errorCapture is an Express error middleware: it records the error and passes it on unchanged to the normal error handler. captureProcessError() does the same for crashes outside a request.
 *
 * CONNECTS TO: db table error_events (migration 011), lib/page-pattern.ts, app.ts (mounted before the error handler), server.ts (process-level errors), modules/admin/admin-ops.ts (the list for admins),
 *   modules/client-errors/client-errors.ts (website crash reports).
 *
 * AI NOTE: Capturing must never throw or slow a response: it runs in the background and swallows its own failures. Never add request data to what is stored.
 */
import { createHash } from "node:crypto";
import type { ErrorRequestHandler, Request } from "express";
import { logger } from "../config/config";
import { query } from "../db/database";
import { normalizePage } from "./page-pattern";

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

export function scrubMessage(text: string): string {
  return text
    .replace(/postgres(?:ql)?:\/\/\S+/gi, "[database-url]")
    .replace(/https?:\/\/[^\s?#]+(?:\?\S*)?/gi, (match) => match.split("?")[0] ?? match)
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*/g, "[token]")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/\bbearer\s+\S+/gi, "bearer [hidden]")
    .replace(/\b(token|key|secret|password|passkey)=\S+/gi, "$1=[hidden]")
    .replace(/\d{7,}/g, "[number]")
    .slice(0, 300);
}

export function normalizeForFingerprint(message: string): string {
  return scrubMessage(message).replace(UUID_RE, "#").replace(/\d+/g, "#").toLowerCase().slice(0, 200);
}

/** The first stack frame that is our own code, as "file.ts:123", or null. */
export function topFrame(stack?: string): string | null {
  if (!stack) return null;
  for (const line of stack.split("\n").slice(1)) {
    if (line.includes("node_modules") || line.includes("node:internal")) continue;
    const match = /([\w.-]+\.(?:ts|js)):(\d+):\d+/.exec(line);
    if (match) return `${match[1]}:${match[2]}`;
  }
  return null;
}

export function fingerprintOf(name: string, message: string, stack?: string): string {
  return createHash("sha1").update(`${name}|${normalizeForFingerprint(message)}|${topFrame(stack) ?? ""}`).digest("hex").slice(0, 16);
}

/** Only unexpected errors are worth capturing: client errors (below 500) are not. */
export function shouldCapture(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return true;
  const record = err as { status?: unknown; statusCode?: unknown };
  const status = typeof record.status === "number" ? record.status : typeof record.statusCode === "number" ? record.statusCode : undefined;
  return !(status !== undefined && status < 500);
}

let windowStart = Date.now();
let inWindow = 0;
function allowCapture(): boolean {
  const now = Date.now();
  if (now - windowStart > 60_000) {
    windowStart = now;
    inWindow = 0;
  }
  inWindow += 1;
  return inWindow <= 60;
}

function routeOf(req: Request): string {
  const pattern = (req.route as { path?: unknown } | undefined)?.path;
  return `${req.method} ${req.baseUrl}${typeof pattern === "string" ? pattern : ""}`.slice(0, 200);
}

async function upsertEvent(fingerprint: string, name: string, message: string, stackTop: string | null, route: string | null, statusCode: number, requestId: string | null): Promise<void> {
  await query(
    `INSERT INTO error_events (fingerprint, name, message, stack_top, route, status_code, sample_request_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (fingerprint) DO UPDATE
       SET occurrences = error_events.occurrences + 1,
           last_seen = now(),
           sample_request_id = COALESCE(EXCLUDED.sample_request_id, error_events.sample_request_id),
           status = CASE WHEN error_events.status = 'resolved' THEN 'open' ELSE error_events.status END`,
    [fingerprint, name, message, stackTop, route, statusCode, requestId],
  );
}

async function store(err: unknown, route: string | null, requestId: string | null): Promise<void> {
  if (!allowCapture()) return;
  const name = (err instanceof Error ? err.name : "NonError").slice(0, 80);
  const rawMessage = err instanceof Error ? err.message : String(err);
  const stack = err instanceof Error ? err.stack : undefined;
  const statusRaw = typeof err === "object" && err !== null ? (err as { status?: unknown }).status : undefined;
  await upsertEvent(fingerprintOf(name, rawMessage, stack), name, scrubMessage(rawMessage), topFrame(stack), route, typeof statusRaw === "number" ? statusRaw : 500, requestId);
}

/** Records an error that happened while handling a request. Never throws. */
export async function captureError(err: unknown, req?: Request): Promise<void> {
  try {
    await store(err, req ? routeOf(req) : null, req?.requestId ?? null);
  } catch (failure) {
    logger.warn({ err: failure }, "Could not record an error");
  }
}

/** Records a crash outside any request (unhandled rejection and so on). Never throws. */
export async function captureProcessError(err: unknown): Promise<void> {
  await captureError(err);
}

export interface ClientErrorInput {
  name: string;
  message: string;
  /** The page address; only its PATTERN is stored. */
  page: string;
  stack?: string;
}

/** Records a crash report sent by the website. Stores only a scrubbed message, the page PATTERN and a code location. Never throws. */
export async function captureClientError(input: ClientErrorInput): Promise<void> {
  try {
    if (!allowCapture()) return;
    const name = `Web: ${scrubMessage(input.name).slice(0, 60)}`;
    const route = `WEB ${normalizePage(input.page)}`;
    const fingerprint = createHash("sha1").update(`${name}|${normalizeForFingerprint(input.message)}|${route}`).digest("hex").slice(0, 16);
    await upsertEvent(fingerprint, name, scrubMessage(input.message), topFrame(input.stack ? `x\n${input.stack}` : undefined), route, 0, null);
  } catch (failure) {
    logger.warn({ err: failure }, "Could not record a website crash");
  }
}

/** Express error middleware: records unexpected errors, then passes them on unchanged. */
export const errorCapture: ErrorRequestHandler = (err, req, _res, next) => {
  if (shouldCapture(err)) void captureError(err, req);
  next(err);
};

// File: server/src/lib/error-capture.ts
// End of file