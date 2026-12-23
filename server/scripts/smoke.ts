/**
 * PROJECT: E Marks the Spot
 * FILE: server/scripts/smoke.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   A quick check of a RUNNING server (local, or after a deployment): is everything mounted where it should be, are the protected routes really protected, and are the basic security headers there?
 *
 * DETAILED EXPLANATION:
 *   Run from the server folder with the server already running:
 *     npx tsx scripts/smoke.ts                                   (checks http://localhost:4000)
 *     $env:SMOKE_BASE_URL = "https://api.your-domain.example"; npx tsx scripts/smoke.ts   (checks a deployed server)
 *   It needs no account and sends only harmless GET requests. It checks:
 *     - /health says ok and the database is reachable; the API root answers;
 *     - the public routes answer with the right shape (legal version, invite switch, Plus plans, the Places directory, sponsored hunts, the public feed, ranked search, suggestions);
 *     - an unknown address answers 404;
 *     - 18 protected routes (member and admin) answer 401 when nobody is signed in. A 500 or 404 here means a route is missing, mounted in the wrong order, or broken;
 *     - security headers: nosniff is present and x-powered-by is hidden;
 *     - CORS: a stranger's website is NOT allowed to read answers.
 *   Each line starts with [ok], [slow] (answered, but over 1.5 seconds) or [FAIL]. The exit code is 1 when anything failed, so it can be used in a deployment script.
 *
 * AI NOTE: When a new route group is mounted, add one protected or public line here. Keep the checks harmless (GET only, no data created).
 */
const BASE = (process.env["SMOKE_BASE_URL"] ?? "http://localhost:4000").replace(/\/$/, "");
const TIMEOUT_MS = 10_000;
const SLOW_MS = 1500;

type Body = Record<string, unknown>;
interface Check {
  name: string;
  path: string;
  expect: number;
  headers?: Record<string, string>;
  json?: (body: Body) => string | null;
  extra?: (response: Response) => string | null;
}

const isArray = (value: unknown): boolean => Array.isArray(value);
const hasString = (body: Body, key: string): string | null => (typeof body[key] === "string" ? null : `missing text field "${key}"`);

const PROTECTED = [
  "/api/v1/onboarding", "/api/v1/legal/status", "/api/v1/support/mine", "/api/v1/my-data", "/api/v1/insights/overview", "/api/v1/payments/me",
  "/api/v1/business/mine", "/api/v1/feed/home", "/api/v1/feed/following", "/api/v1/digest",
  "/api/v1/admin/beta/overview", "/api/v1/admin/ops/summary", "/api/v1/admin/jobs", "/api/v1/admin/payments/summary", "/api/v1/admin/business",
  "/api/v1/admin/business-images/pending", "/api/v1/admin/invites", "/api/v1/admin/support",
];

const checks: Check[] = [
  { name: "health", path: "/health", expect: 200, json: (b) => (b["status"] === "ok" && b["database"] === true ? null : `status=${String(b["status"])} database=${String(b["database"])}`) },
  { name: "api root", path: "/api/v1", expect: 200, json: (b) => hasString(b, "name") },
  { name: "legal version", path: "/api/v1/legal/version", expect: 200, json: (b) => hasString(b, "version") },
  { name: "invites required", path: "/api/v1/invites/required", expect: 200, json: (b) => (typeof b["required"] === "boolean" ? null : "required is not true or false") },
  { name: "plus plans", path: "/api/v1/payments/plans", expect: 200, json: (b) => (isArray(b["plans"]) ? null : "plans is not a list") },
  { name: "places directory", path: "/api/v1/business", expect: 200, json: (b) => (isArray(b["items"]) ? null : "items is not a list") },
  { name: "sponsored hunts", path: "/api/v1/business/sponsored-hunts", expect: 200, json: (b) => (isArray(b["items"]) ? null : "items is not a list") },
  { name: "trending feed (public)", path: "/api/v1/feed/trending?limit=3", expect: 200, json: (b) => (isArray(b["items"]) ? null : "items is not a list") },
  { name: "ranked search (public)", path: "/api/v1/feed/search?q=ab", expect: 200, json: (b) => (isArray(b["items"]) ? null : "items is not a list") },
  { name: "search suggestions", path: "/api/v1/suggest?q=a", expect: 200, json: (b) => (isArray(b["suggestions"]) ? null : "suggestions is not a list") },
  { name: "unknown route answers 404", path: "/api/v1/this-route-does-not-exist", expect: 404 },
  ...PROTECTED.map((path): Check => ({ name: `protected: ${path}`, path, expect: 401 })),
  {
    name: "security headers",
    path: "/health",
    expect: 200,
    extra: (r) => {
      if (r.headers.get("x-content-type-options") !== "nosniff") return "x-content-type-options: nosniff is missing";
      if (r.headers.get("x-powered-by")) return "x-powered-by should be hidden";
      return null;
    },
  },
  {
    name: "CORS refuses a stranger's website",
    path: "/health",
    expect: 200,
    headers: { Origin: "https://evil.example" },
    extra: (r) => {
      const allowed = r.headers.get("access-control-allow-origin");
      return allowed === "*" || allowed === "https://evil.example" ? `a stranger's website is allowed (${allowed})` : null;
    },
  },
];

async function run(): Promise<void> {
  console.log(`E Marks the Spot smoke test against ${BASE}\n`);
  let failed = 0;
  let slow = 0;
  for (const check of checks) {
    const started = Date.now();
    let problem: string | null = null;
    try {
      const response = await fetch(`${BASE}${check.path}`, { headers: check.headers ?? {}, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "manual" });
      if (response.status !== check.expect) problem = `expected ${check.expect} but got ${response.status}`;
      else if (check.json) {
        let body: Body = {};
        try {
          body = (await response.json()) as Body;
        } catch {
          problem = "the answer is not JSON";
        }
        if (!problem) problem = check.json(body);
      }
      if (!problem && check.extra) problem = check.extra(response);
    } catch (err) {
      problem = err instanceof Error && err.name === "TimeoutError" ? `no answer within ${TIMEOUT_MS / 1000} s` : `could not connect (${err instanceof Error ? err.message : String(err)})`;
    }
    const ms = Date.now() - started;
    if (problem) {
      failed += 1;
      console.log(`[FAIL] ${check.name}: ${problem}`);
    } else if (ms > SLOW_MS) {
      slow += 1;
      console.log(`[slow] ${check.name} (${ms} ms)`);
    } else {
      console.log(`[ok]   ${check.name} (${ms} ms)`);
    }
  }
  console.log(`\n${checks.length - failed} of ${checks.length} checks passed${slow > 0 ? `, ${slow} slow` : ""}.`);
  if (failed > 0) console.log("Fix the [FAIL] lines, then run the smoke test again.");
  process.exit(failed > 0 ? 1 : 0);
}

void run();

// File: server/scripts/smoke.ts
// End of file