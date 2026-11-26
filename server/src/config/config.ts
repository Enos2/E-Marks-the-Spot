/**
 * File: server/src/config/config.ts
 * Purpose: Loads and strictly validates every environment variable (zod), and exports the shared logger (pino) with secret redaction.
 *          The server refuses to start if any required setting is missing or weak.
 * Project: E Marks the Spot
 * STATUS: NEW FILE
 *
 * AI NOTE: Every new setting MUST be added to the zod schema below AND to server/.env.example.
 *          Never read process.env anywhere else in the codebase - import { env } from this file.
 *          Never log secrets. The logger redacts common secret fields, but do not rely on that alone.
 */
import "dotenv/config";
import pino from "pino";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),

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

  FIELD_ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, "FIELD_ENCRYPTION_KEY must be exactly 64 hex characters (32 bytes)"),
  COOKIE_DOMAIN: z.string().min(1).optional(),

  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  ANTHROPIC_MODEL: z.string().min(1).default("claude-sonnet-5-5"),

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

// File: server/src/config/config.ts
// End of file