/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/config/config.ts
 * STATUS: UPDATED FILE - adds every setting needed by the upcoming server modules (media uploads, email, AI assistant,
 *         push notifications, help system, treasure hunts, admin two-factor) and production safety checks.
 *
 * PURPOSE:
 *   Loads and strictly validates every environment variable (zod) and exports the shared logger (pino) with secret
 *   redaction. The server refuses to start if any required setting is missing, malformed or unsafe.
 *
 * DETAILED EXPLANATION:
 *   - envSchema lists every setting with its type, limits and default. Values come from server/.env (see .env.example).
 *   - REQUIRED: DATABASE_URL, CORS_ORIGINS, JWT_ACCESS_SECRET, FIELD_ENCRYPTION_KEY. Everything else has a safe default
 *     or is optional (a feature simply reports "not configured" until its keys are provided).
 *   - FEATURE SWITCHES derived from the settings:
 *       cloudinaryEnabled  true when all three CLOUDINARY_* values are present -> photo uploads work
 *       aiConfigured       true when ANTHROPIC_API_KEY is present -> the AI assistant works
 *   - FLAGS ("true"/"false" strings in .env) are converted to real booleans by the flag() helper.
 *   - PRODUCTION CHECKS (NODE_ENV=production): every CORS origin and APP_BASE_URL must use https://. A violation stops the server.
 *   - HELP / HUNT LIMITS (HELP_*, HUNT_*) tune the "I am lost" system and the anti-cheating checks of treasure hunts.
 *   - The logger redacts passwords, tokens and authorization headers so secrets never reach log files.
 *
 * AI NOTE: Every new setting MUST be added to the zod schema below AND to server/.env.example.
 *          Never read process.env anywhere else in the codebase - import { env } from this file.
 *          Never log secrets. The logger redacts common secret fields, but do not rely on that alone.
 */
import "dotenv/config";
import pino from "pino";
import { z } from "zod";

/** "true"/"false" text in .env -> boolean, with a default. */
const flag = (defaultValue: boolean) =>
  z
    .enum(["true", "false"])
    .default(defaultValue ? "true" : "false")
    .transform((value) => value === "true");

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  APP_BASE_URL: z.string().url().default("http://localhost:5173"),

  DATABASE_URL: z
    .string()
    .min(1)
    .refine((v) => v.startsWith("postgres://") || v.startsWith("postgresql://"), "DATABASE_URL must be a Postgres connection string"),

  CORS_ORIGINS: z.string().min(1, "CORS_ORIGINS is required (comma-separated list of allowed origins)"),
  TRUST_PROXY: z.coerce.number().int().min(0).default(1),

  JWT_ACCESS_SECRET: z.string().min(32, "JWT_ACCESS_SECRET must be at least 32 characters"),
  JWT_ISSUER: z.string().min(1).default("emarksthespot"),
  JWT_AUDIENCE: z.string().min(1).default("emarksthespot-clients"),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),

  MAX_FAILED_LOGINS: z.coerce.number().int().min(3).max(20).default(5),
  LOCKOUT_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
  ADMIN_REQUIRE_2FA: flag(true),

  FIELD_ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, "FIELD_ENCRYPTION_KEY must be exactly 64 hex characters (32 bytes)"),
  COOKIE_DOMAIN: z.string().min(1).optional(),

  // Photos (Cloudinary signed direct uploads)
  CLOUDINARY_CLOUD_NAME: z.string().min(1).optional(),
  CLOUDINARY_API_KEY: z.string().min(1).optional(),
  CLOUDINARY_API_SECRET: z.string().min(1).optional(),
  CLOUDINARY_FOLDER: z.string().min(1).default("emarksthespot"),
  MAX_PHOTOS_PER_MARK: z.coerce.number().int().min(1).max(30).default(10),
  MAX_UPLOAD_SIGNS_PER_DAY: z.coerce.number().int().min(1).max(1000).default(100),

  // Anti-spam
  MAX_MARKS_PER_DAY: z.coerce.number().int().min(1).max(2000).default(200),

  // Email
  EMAIL_PROVIDER: z.enum(["console", "resend"]).default("console"),
  RESEND_API_KEY: z.string().min(1).optional(),
  EMAIL_FROM: z.string().min(3).default("E Marks the Spot <no-reply@emarksthespot.app>"),

  // AI assistant (Claude API, server-side only)
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  ANTHROPIC_MODEL: z.string().min(1).default("claude-sonnet-5-5"),
  AI_DAILY_LIMIT_PER_USER: z.coerce.number().int().min(0).max(1000).default(30),
  AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(100).max(4000).default(700),

  // Push notifications (Expo)
  EXPO_PUSH_ENABLED: flag(true),
  EXPO_ACCESS_TOKEN: z.string().min(1).optional(),

  // "I am lost" help system
  HELP_NEARBY_RADIUS_M: z.coerce.number().int().min(500).max(50_000).default(5000),
  HELP_COOLDOWN_SECONDS: z.coerce.number().int().min(10).max(3600).default(120),

  // Treasure hunt anti-cheating
  HUNT_MAX_ACCURACY_M: z.coerce.number().int().min(5).max(500).default(60),
  HUNT_MAX_SPEED_MS: z.coerce.number().int().min(5).max(300).default(60),

  SEED_ADMIN_EMAIL: z.string().email().optional(),
  SEED_ADMIN_USERNAME: z.string().min(3).max(30).optional(),
  SEED_ADMIN_PASSWORD: z.string().min(10).max(128).optional(),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  // Printed with console because the logger needs the validated env to exist first.
  console.error("\n[E Marks the Spot] Invalid environment configuration:");
  for (const issue of parsed.error.issues) {
    console.error(`  - ${issue.path.join(".") || "(root)"}: ${issue.message}`);
  }
  console.error("\nFix server/.env (see server/.env.example) and restart.\n");
  process.exit(1);
}

export const env = parsed.data;
export const isProd = env.NODE_ENV === "production";

/** Allowed browser origins for CORS and the origin guard. Wildcards are never allowed. */
export const corsOrigins: string[] = env.CORS_ORIGINS.split(",")
  .map((o) => o.trim().replace(/\/$/, ""))
  .filter((o) => o.length > 0);

if (corsOrigins.includes("*")) {
  console.error("[E Marks the Spot] CORS_ORIGINS must not contain '*'. List explicit origins.");
  process.exit(1);
}

if (isProd) {
  const insecure = corsOrigins.filter((o) => !o.startsWith("https://"));
  if (insecure.length > 0 || !env.APP_BASE_URL.startsWith("https://")) {
    console.error("[E Marks the Spot] In production every CORS origin and APP_BASE_URL must start with https://");
    process.exit(1);
  }
}

/** True when all Cloudinary settings exist, so photo uploads can work. */
export const cloudinaryEnabled = Boolean(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET);

/** True when an Anthropic API key exists, so the AI assistant can work. */
export const aiConfigured = Boolean(env.ANTHROPIC_API_KEY);

export const logger = pino({
  level: env.LOG_LEVEL,
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "*.password",
      "*.newPassword",
      "*.currentPassword",
      "*.password_hash",
      "*.refreshToken",
      "*.accessToken",
      "*.token",
    ],
    censor: "[redacted]",
  },
});

if (isProd && !env.ADMIN_REQUIRE_2FA) {
  logger.warn("ADMIN_REQUIRE_2FA is false in production. Admin accounts are not protected by two-factor login!");
}
if (isProd && env.EMAIL_PROVIDER === "console") {
  logger.warn("EMAIL_PROVIDER is 'console' in production. Verification and reset emails are NOT being sent.");
}

// File: server/src/config/config.ts
// End of file