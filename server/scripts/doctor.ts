/**
 * PROJECT: E Marks the Spot
 * FILE: server/scripts/doctor.ts
 * STATUS: UPDATED FILE - accepts sslmode=verify-full (and verify-ca) as a good Neon connection setting, not only sslmode=require (the pg driver now prints a notice recommending verify-full).
 *
 * PURPOSE:
 *   A self-check ("doctor") for the server: finds the most common setup and deployment mistakes in a minute, before they turn into confusing errors.
 *
 * DETAILED EXPLANATION:
 *   Run from the server folder:   npx tsx scripts/doctor.ts
 *   It reads server/.env the same way the server does (values already set in the terminal win), then checks, in order:
 *     1. ENVIRONMENT (no secrets are ever printed): Node version (20 or newer); DATABASE_URL looks like a Postgres address and uses SSL when it is not local; JWT_ACCESS_SECRET is at
 *        least 32 characters and is not a placeholder; FIELD_ENCRYPTION_KEY is 64 hex characters; CORS_ORIGINS has valid origins without a trailing slash; production settings (HTTPS
 *        website address, TRUST_PROXY, two-factor for admins); optional services (photos, AI, email) are reported as configured or not; a leftover SEED_ADMIN_PASSWORD is flagged.
 *     2. PAYMENTS: the mode (off, simulated, daraja), prices, and every problem in the M-Pesa settings in words (the same check the server uses).
 *     3. DATABASE (only when the environment has no FAIL): connects and times a ping; checks the postgis, citext and pg_trgm extensions; compares the migration files with the ones recorded
 *        as applied and lists what is pending; checks that a super admin exists and counts members; counts Plus members and waiting payments when the payment tables exist.
 *   Every line starts with [ok], [info], [WARN] or [FAIL]. The exit code is 1 when anything FAILED, so it can also be used in a deployment script.
 *
 * AI NOTE: Never print a secret value, only whether it passes. Environment variable names must match server/.env.example and src/config/config.ts.
 */
import fs from "node:fs";
import path from "node:path";
import { readPaymentsConfig } from "../src/payments/config";

type Level = "ok" | "info" | "warn" | "fail";
const counts: Record<Level, number> = { ok: 0, info: 0, warn: 0, fail: 0 };
const LABEL: Record<Level, string> = { ok: "[ok]  ", info: "[info]", warn: "[WARN]", fail: "[FAIL]" };

function report(level: Level, text: string): void {
  counts[level] += 1;
  console.log(`${LABEL[level]} ${text}`);
}

/** Minimal .env reader: KEY=VALUE lines, quotes removed, never overrides a value that is already set. */
function loadDotEnv(file: string): boolean {
  if (!fs.existsSync(file)) return false;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (process.env[key] === undefined) process.env[key] = value;
  }
  return true;
}

const env = (name: string): string => (process.env[name] ?? "").trim();

function checkEnvironment(): void {
  console.log("\n== Environment ==");
  const major = Number(process.versions.node.split(".")[0]);
  if (major >= 20) report("ok", `Node.js ${process.versions.node}`);
  else report("fail", `Node.js ${process.versions.node} is too old: install Node 20 or newer`);

  const envFile = path.resolve(process.cwd(), ".env");
  if (loadDotEnv(envFile)) report("ok", "server/.env found");
  else report("warn", "No server/.env file here. Values must come from the hosting environment. (Run this from the server folder.)");

  const production = env("NODE_ENV") === "production";
  report("info", `NODE_ENV is "${env("NODE_ENV") || "(not set)"}"`);

  const database = env("DATABASE_URL");
  if (!database) report("fail", "DATABASE_URL is missing");
  else if (!/^postgres(ql)?:\/\//i.test(database)) report("fail", "DATABASE_URL must start with postgresql://");
  else {
    const local = /@(localhost|127\.0\.0\.1)/i.test(database);
    if (!local && !/sslmode=(require|verify-full|verify-ca)/i.test(database)) report("warn", "DATABASE_URL is not local and has no sslmode: Neon needs ?sslmode=verify-full (or require)");
    else report("ok", "DATABASE_URL looks right");
  }

  const jwt = env("JWT_ACCESS_SECRET");
  if (!jwt) report("fail", "JWT_ACCESS_SECRET is missing");
  else if (jwt.length < 32) report("fail", `JWT_ACCESS_SECRET is only ${jwt.length} characters: use at least 32 (random)`);
  else if (/change|example|secret_here|placeholder|password/i.test(jwt)) report("fail", "JWT_ACCESS_SECRET looks like a placeholder: generate a random one");
  else report("ok", "JWT_ACCESS_SECRET length is fine");

  const key = env("FIELD_ENCRYPTION_KEY");
  if (!key) report("fail", "FIELD_ENCRYPTION_KEY is missing");
  else if (!/^[0-9a-fA-F]{64}$/.test(key)) report("fail", "FIELD_ENCRYPTION_KEY must be exactly 64 hex characters");
  else report("ok", "FIELD_ENCRYPTION_KEY format is fine (keep a backup: if it is lost, encrypted contacts cannot be read)");

  const origins = env("CORS_ORIGINS");
  if (!origins) report("warn", "CORS_ORIGINS is empty: the website will be blocked (the default is only for local use)");
  else {
    const list = origins.split(",").map((o) => o.trim()).filter(Boolean);
    const bad = list.filter((o) => !/^https?:\/\/[^/\s]+$/i.test(o));
    if (bad.length > 0) report("fail", `CORS_ORIGINS has invalid entries (no path, no trailing slash): ${bad.join(", ")}`);
    else report("ok", `CORS_ORIGINS has ${list.length} origin(s)`);
    if (production && list.some((o) => o.startsWith("http://"))) report("warn", "CORS_ORIGINS contains http:// origins in production");
  }

  const base = env("APP_BASE_URL");
  if (!base) report(production ? "warn" : "info", "APP_BASE_URL is not set (email links need the public website address)");
  else if (production && !base.startsWith("https://")) report("warn", "APP_BASE_URL should start with https:// in production");
  else report("ok", "APP_BASE_URL is set");

  if (production) {
    if (!env("TRUST_PROXY") || env("TRUST_PROXY") === "0") report("warn", "TRUST_PROXY is 0 in production: behind a host's proxy it is usually 1 (otherwise every visitor looks like one IP and rate limits misbehave)");
    else report("ok", `TRUST_PROXY is ${env("TRUST_PROXY")}`);
    if (env("ADMIN_REQUIRE_2FA").toLowerCase() === "false") report("fail", "ADMIN_REQUIRE_2FA is false in production: admins must use two-factor login");
  }

  const cloudinary = ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"].filter((name) => env(name));
  if (cloudinary.length === 3) report("ok", "Photo uploads (Cloudinary) are configured");
  else if (cloudinary.length === 0) report("info", "Photo uploads (Cloudinary) are NOT configured: marks cannot have photos yet");
  else report("warn", "Cloudinary is only partly configured: set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET");

  if (env("ANTHROPIC_API_KEY")) report("ok", "AI assistant key is present");
  else report("info", "AI assistant is NOT configured (ANTHROPIC_API_KEY missing): the AI features say 'not available'");

  const provider = env("EMAIL_PROVIDER") || "console";
  if (provider === "console") report(production ? "warn" : "info", "EMAIL_PROVIDER=console: emails are printed in the server log, not sent");
  else report("ok", `EMAIL_PROVIDER=${provider}`);

  if (env("SEED_ADMIN_PASSWORD")) report("warn", "SEED_ADMIN_PASSWORD is still set. Remove it once the super admin exists.");
}

function checkPayments(): void {
  console.log("\n== Payments (Plus) ==");
  const config = readPaymentsConfig(process.env);
  if (config.mode === "off" && config.problems.length === 0) {
    report("info", "Payments are OFF (PAYMENTS_MODE not set): Plus cannot be bought yet");
    return;
  }
  for (const problem of config.problems) report(config.mode === "daraja" || config.mode === "simulated" ? "fail" : "warn", problem);
  if (config.usable) {
    if (config.mode === "simulated") report("warn", "PAYMENTS_MODE=simulated: for development only, no real money moves");
    else report("ok", `M-Pesa (${config.darajaEnv}) is configured; callback address ends with /api/v1/payments/mpesa/callback/<secret>`);
    report("info", `Prices: Plus month KES ${config.prices.plus_month}, Plus year KES ${config.prices.plus_year} (placeholders: decide your own)`);
  }
}

async function checkDatabase(): Promise<void> {
  console.log("\n== Database ==");
  const db = await import("../src/db/database");
  try {
    const started = Date.now();
    const alive = await db.pingDatabase();
    const ms = Date.now() - started;
    if (!alive) {
      report("fail", "Cannot connect to the database. Check DATABASE_URL, the password, and that the Neon project is not suspended.");
      return;
    }
    report(ms > 400 ? "warn" : "ok", `Connected (ping ${ms} ms)${ms > 400 ? ": slow; the first request after idle time can be slow on free Neon" : ""}`);

    const extensions = await db.query<{ extname: string }>("SELECT extname FROM pg_extension");
    const have = new Set(extensions.rows.map((r) => r.extname));
    for (const [name, needed] of [["postgis", true], ["citext", true], ["pg_trgm", false]] as const) {
      if (have.has(name)) report("ok", `Extension ${name} is enabled`);
      else report(needed ? "fail" : "warn", `Extension ${name} is NOT enabled${needed ? " (required: run the migrations)" : " (search works, only more slowly)"}`);
    }

    const dir = path.resolve(__dirname, "../db/migrations");
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    let applied = new Set<string>();
    try {
      const rows = await db.query<{ filename: string }>("SELECT filename FROM schema_migrations");
      applied = new Set(rows.rows.map((r) => r.filename));
    } catch {
      report("fail", "No migrations have been applied yet. Run: npm run migrate");
      return;
    }
    const pending = files.filter((f) => !applied.has(f));
    if (pending.length === 0) report("ok", `All ${files.length} migrations are applied`);
    else report("fail", `${pending.length} migration(s) pending: ${pending.join(", ")}. Run: npm run migrate`);
    const unknown = [...applied].filter((f) => !files.includes(f));
    if (unknown.length > 0) report("warn", `The database has migrations this code does not know: ${unknown.join(", ")} (an older version of the code?)`);
    if (pending.length > 0) return;

    const admins = await db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'super_admin' AND u.status = 'active'",
    );
    if ((admins.rows[0]?.n ?? 0) > 0) report("ok", "A super admin exists");
    else report("warn", "No active super admin yet. Run: npm run seed:admin");

    const users = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM users");
    report("info", `${users.rows[0]?.n ?? 0} member account(s) in the database`);

    const plus = await db.query<{ members: number; waiting: number }>(
      `SELECT (SELECT count(*)::int FROM memberships WHERE current_period_end > now()) AS members,
              (SELECT count(*)::int FROM payments WHERE status = 'pending') AS waiting`,
    );
    report("info", `${plus.rows[0]?.members ?? 0} Plus member(s), ${plus.rows[0]?.waiting ?? 0} payment(s) waiting`);
    const stuck = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM payments WHERE status = 'pending' AND created_at < now() - interval '1 hour'");
    if ((stuck.rows[0]?.n ?? 0) > 0) report("warn", `${stuck.rows[0]?.n} payment(s) have been pending for over an hour: open Admin, Payments and press Reconcile`);
  } finally {
    await db.closePool();
  }
}

async function main(): Promise<void> {
  console.log("E Marks the Spot: server doctor");
  checkEnvironment();
  checkPayments();
  if (counts.fail > 0) {
    console.log("\nFix the FAIL lines above, then run the doctor again (the database check is skipped until then).");
  } else {
    try {
      await checkDatabase();
    } catch (err) {
      report("fail", `The database check crashed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  console.log(`\nSummary: ${counts.ok} ok, ${counts.warn} warning(s), ${counts.fail} failure(s).`);
  process.exit(counts.fail > 0 ? 1 : 0);
}

void main();

// File: server/scripts/doctor.ts
// End of file