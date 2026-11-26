/**
 * File: server/src/security/security-core.ts
 * Purpose: Core security primitives for E Marks the Spot: Argon2id password hashing, password policy, JWT access tokens,
 *          opaque refresh tokens (SHA-256 hashed for storage), AES-256-GCM field encryption, text sanitising,
 *          UUID validation and location fuzzing (privacy).
 * Project: E Marks the Spot
 * STATUS: NEW FILE
 *
 * AI NOTE: Do NOT weaken the Argon2 settings, switch JWT away from HS256 with a pinned algorithm list, store raw refresh tokens,
 *          or replace crypto.randomBytes with Math.random. Other modules import these helpers - do not rename exports
 *          without updating every importer.
 */
import crypto from "node:crypto";
import argon2 from "argon2";
import jwt from "jsonwebtoken";
import { env } from "../config/config";

/* ------------------------------------------------------------------ */
/* Passwords                                                            */
/* ------------------------------------------------------------------ */

/** Argon2id with OWASP-recommended minimum parameters (19 MiB memory, 2 iterations, 1 lane). */
export async function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
}

export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

let dummyHashPromise: Promise<string> | null = null;

/**
 * Spends the same time as a real password check. Call it when the account does not exist (or is locked)
 * so response timing does not reveal which accounts exist.
 */
export async function burnPasswordCheck(plain: string): Promise<void> {
  dummyHashPromise ??= hashPassword(crypto.randomBytes(16).toString("hex"));
  await verifyPassword(await dummyHashPromise, plain);
}

const COMMON_PASSWORDS = new Set([
  "password", "password1", "password123", "1234567890", "12345678910", "qwertyuiop", "qwerty12345", "iloveyou123",
  "letmein123", "welcome123", "admin12345", "changeme123", "0123456789", "abcdefghij", "passw0rd123", "kenya12345",
  "nairobi123", "emarksthespot", "marksthespot",
]);

/** Returns a human-readable problem with the password, or null when it is acceptable. */
export function checkPasswordPolicy(password: string, context: { email?: string; username?: string } = {}): string | null {
  if (password.length < 10) return "Password must be at least 10 characters long.";
  if (password.length > 128) return "Password must be at most 128 characters long.";
  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) return "That password is too common. Choose something harder to guess.";
  if (/^(.)\1+$/.test(password)) return "Password cannot be a single repeated character.";

  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
  if (classes < 2) return "Use a mix of at least two kinds of characters (letters, numbers, symbols).";

  const username = context.username?.toLowerCase();
  if (username && username.length >= 3 && lower.includes(username)) return "Password must not contain your username.";
  const emailLocal = context.email?.toLowerCase().split("@")[0];
  if (emailLocal && emailLocal.length >= 3 && lower.includes(emailLocal)) return "Password must not contain your email name.";
  return null;
}

/* ------------------------------------------------------------------ */
/* Access tokens (JWT) - short-lived, carry ONLY the user id.           */
/* Role and rank are always read from the database on each request so   */
/* demotions and bans take effect immediately.                          */
/* ------------------------------------------------------------------ */

export function signAccessToken(userId: string): string {
  return jwt.sign({}, env.JWT_ACCESS_SECRET, {
    algorithm: "HS256",
    subject: userId,
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
    expiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
    jwtid: crypto.randomUUID(),
  });
}

export function verifyAccessToken(token: string): { userId: string } | null {
  try {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      algorithms: ["HS256"],
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    });
    if (typeof decoded === "string" || typeof decoded.sub !== "string") return null;
    return { userId: decoded.sub };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Opaque tokens (refresh tokens, verification codes, invite codes)     */
/* ------------------------------------------------------------------ */

/** 384 bits of randomness, URL-safe. Give this to the client; store only hashToken(token). */
export function generateOpaqueToken(): string {
  return crypto.randomBytes(48).toString("base64url");
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/* ------------------------------------------------------------------ */
/* Field encryption (AES-256-GCM) for sensitive columns such as TOTP    */
/* secrets and emergency contacts. Format: v1.<iv>.<tag>.<ciphertext>   */
/* ------------------------------------------------------------------ */

const fieldKey = Buffer.from(env.FIELD_ENCRYPTION_KEY, "hex");

export function encryptField(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", fieldKey, iv);
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64url"), tag.toString("base64url"), ciphertext.toString("base64url")].join(".");
}

export function decryptField(payload: string): string {
  const [version, ivB64, tagB64, dataB64] = payload.split(".");
  if (version !== "v1" || !ivB64 || !tagB64 || !dataB64) throw new Error("Unsupported encrypted field format");
  const decipher = crypto.createDecipheriv("aes-256-gcm", fieldKey, Buffer.from(ivB64, "base64url"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64url")), decipher.final()]).toString("utf8");
}

/* ------------------------------------------------------------------ */
/* Input hygiene and validation helpers                                 */
/* ------------------------------------------------------------------ */

/**
 * Normalises user-written text: Unicode NFC, removes control characters (keeps newline and tab),
 * collapses runs of blank lines, trims and caps the length. This is NOT HTML escaping -
 * clients must still render user text as text, never as HTML.
 */
export function sanitizeUserText(input: string, maxLength: number): string {
  return input
    .normalize("NFC")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, maxLength);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/* ------------------------------------------------------------------ */
/* Location privacy                                                     */
/* ------------------------------------------------------------------ */

function secureRandomFraction(): number {
  return crypto.randomBytes(4).readUInt32BE(0) / 0x1_0000_0000;
}

/**
 * Returns a point randomly displaced by up to maxMeters. Used when a mark has hide_exact_location = true
 * so other people see an approximate area instead of the exact spot.
 */
export function fuzzCoordinates(lat: number, lng: number, maxMeters = 300): { lat: number; lng: number } {
  const distance = Math.sqrt(secureRandomFraction()) * maxMeters;
  const angle = secureRandomFraction() * 2 * Math.PI;
  const metersPerDegreeLat = 111_320;
  const metersPerDegreeLng = 111_320 * Math.max(Math.cos((lat * Math.PI) / 180), 0.01);
  const fuzzedLat = lat + (distance * Math.sin(angle)) / metersPerDegreeLat;
  const fuzzedLng = lng + (distance * Math.cos(angle)) / metersPerDegreeLng;
  return {
    lat: Math.max(-90, Math.min(90, fuzzedLat)),
    lng: Math.max(-180, Math.min(180, fuzzedLng)),
  };
}

// File: server/src/security/security-core.ts
// End of file