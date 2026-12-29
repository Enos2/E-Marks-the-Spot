/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/client-errors.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Tells the server when the website crashes, so the team can fix it. Used by the error boundary and by two global listeners.
 *
 * DETAILED EXPLANATION:
 *   - reportClientError(kind, error) sends a small report: the type of the error, its message (cut to 500 characters), the page address and a short part of the stack. The SERVER removes personal details
 *     and keeps only a pattern of the page address (for example /marks/:id). Nothing about the member is sent: no name, no account, no token.
 *   - installClientErrorReporting() (called once from main.tsx) listens for script errors ("error") and unhandled promise failures ("unhandledrejection") anywhere on the page.
 *   - To avoid floods, the same error is reported once per page visit, and at most 5 different errors per visit. A failed report is ignored silently: reporting must never cause another crash.
 *   - Harmless browser noise (the "ResizeObserver loop" notice, and errors from browser extensions) is not reported.
 *
 * CONNECTS TO: lib/api.ts (apiRequest), components/ErrorBoundary.tsx, main.tsx, server/src/modules/client-errors/client-errors.ts.
 *
 * AI NOTE: Never add personal data to a report. Keep this file free of anything that can throw.
 */
import { apiRequest } from "./api";

type Kind = "render" | "script" | "promise";

const sent = new Set<string>();
const MAX_DISTINCT = 5;
let installed = false;

function ignorable(message: string, source: string): boolean {
  return /ResizeObserver loop/i.test(message) || /^(chrome|moz|safari)-extension:/i.test(source) || /Script error\.?$/i.test(message);
}

export function reportClientError(kind: Kind, error: unknown, source = ""): void {
  try {
    const name = error instanceof Error ? error.name : "NonError";
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
    if (ignorable(message, source)) return;
    const key = `${kind}|${name}|${message.slice(0, 120)}`;
    if (sent.has(key) || sent.size >= MAX_DISTINCT) return;
    sent.add(key);
    const stack = error instanceof Error && error.stack ? error.stack.slice(0, 2000) : undefined;
    void apiRequest<{ accepted: boolean }>("/client-errors", {
      method: "POST",
      body: { name: `${kind === "render" ? "Render" : kind === "promise" ? "Promise" : "Script"}: ${name}`.slice(0, 80), message, page: window.location.pathname, ...(stack ? { stack } : {}) },
    }).catch(() => undefined);
  } catch {
    // Reporting must never cause another crash.
  }
}

export function installClientErrorReporting(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (event) => reportClientError("script", event.error ?? event.message, event.filename ?? ""));
  window.addEventListener("unhandledrejection", (event) => reportClientError("promise", event.reason));
}

// File: web/src/lib/client-errors.ts
// End of file