/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/client-errors/client-errors.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Receives crash reports from the WEBSITE (a page that fails to draw, a script error) so the team learns about them. Mounted at /api/v1/client-errors.
 *
 * DETAILED EXPLANATION:
 *   POST /  (no sign-in: a crash can happen before or without signing in) body {name, message, page, stack?}. The server stores ONLY: the type of the error, a SCRUBBED message (emails, tokens,
 *   long numbers and addresses removed), the page as a PATTERN (for example /marks/:id, never the real id, name or search words) and a code location from the stack. Reports are grouped and counted in
 *   the same error tracker as server errors (Admin, Operations, Server errors) with the name "Web: ...". Answer: 202.
 *   PROTECTION: at most 10 reports per address (IP) per 10 minutes, plus the general write limit, plus the global limit of 60 stored reports a minute (lib/error-capture.ts). Nothing about the visitor
 *   (address, browser, account) is stored.
 *
 * CONNECTS TO: lib/error-capture.ts (captureClientError), web lib/client-errors.ts.
 *
 * AI NOTE: Never store the visitor's address, account or the raw page address. Keep the size limits.
 */
import { Router, type Request } from "express";
import { z } from "zod";
import { captureClientError } from "../../lib/error-capture";
import { asyncHandler, validate, writeLimiter } from "../../middleware/security-middleware";

export const clientErrorsRouter = Router();

const getBody = <T>(req: Request): T => req.body as unknown as T;

const reportBody = z
  .object({
    name: z.string().trim().min(1).max(80),
    message: z.string().max(500),
    page: z.string().max(300),
    stack: z.string().max(2000).optional(),
  })
  .strict();

const seen = new Map<string, number[]>();
const WINDOW_MS = 10 * 60_000;
const LIMIT = 10;

function allowed(key: string): boolean {
  const now = Date.now();
  const recent = (seen.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= LIMIT) {
    seen.set(key, recent);
    return false;
  }
  recent.push(now);
  seen.set(key, recent);
  if (seen.size > 5000) {
    const oldest = seen.keys().next().value;
    if (oldest !== undefined) seen.delete(oldest);
  }
  return true;
}

clientErrorsRouter.post(
  "/",
  writeLimiter,
  validate(reportBody),
  asyncHandler(async (req, res) => {
    if (allowed(req.ip ?? "unknown")) {
      const body = getBody<z.infer<typeof reportBody>>(req);
      void captureClientError({ name: body.name, message: body.message, page: body.page, ...(body.stack ? { stack: body.stack } : {}) });
    }
    res.status(202).json({ accepted: true });
  }),
);

// File: server/src/modules/client-errors/client-errors.ts
// End of file