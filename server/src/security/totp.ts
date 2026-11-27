/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/security/totp.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Two-factor authentication codes (TOTP, RFC 6238 - the same standard used by Google Authenticator, Authy and Microsoft
 *   Authenticator) implemented with Node's built-in crypto, so no extra package is needed. Used to protect admin accounts
 *   (and any user who turns 2FA on).
 *
 * DETAILED EXPLANATION:
 *   HOW TOTP WORKS: the server and the user's authenticator app share a secret. Every 30 seconds both compute a 6-digit code
 *   from that secret and the current time. If the code the user types matches, they hold the secret.
 *   - generateTotpSecret()   a fresh random 160-bit secret, as base32 text (what authenticator apps expect).
 *   - otpauthUri()           the otpauth:// link to show as a QR code so the user can add the account to their app.
 *   - verifyTotp()           checks a typed code against the previous, current and next 30-second step (tolerates small clock
 *                            drift). REPLAY PROTECTION: it refuses any step that is not newer than the last accepted one, so a
 *                            code that was already used (or sniffed) cannot be used again. The caller stores the returned step.
 *   - generateRecoveryCodes() single-use backup codes for a lost phone. The user sees them once; the database keeps only hashes.
 *   - matchRecoveryCode()    checks a typed backup code against the stored hashes, in constant time.
 *   The secret itself is encrypted in the database with encryptField() (security-core.ts); this file never touches the database.
 *
 * USED BY: server/src/modules/auth/auth.ts (batch 4: 2FA setup, login step 2, disable) and the admin module.
 *
 * AI NOTE: Never log secrets or codes. Keep SHA-1/6 digits/30 seconds: they are what authenticator apps support.
 */
import crypto from "node:crypto";
import { constantTimeEqual, hashToken } from "./security-core";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP_SECONDS = 30;

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buffer) {
    value = ((value << 8) | byte) & 0xfff;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  const clean = text.replace(/=+$/, "").replace(/\s+/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    const index = ALPHABET.indexOf(ch);
    if (index === -1) throw new Error("Invalid base32 text");
    value = ((value << 5) | index) & 0xfff;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

export function otpauthUri(accountName: string, secret: string, issuer = "E Marks the Spot"): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(accountName)}`;
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${STEP_SECONDS}`;
}

function hotp(secret: Buffer, counter: number): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = crypto.createHmac("sha1", secret).update(message).digest();
  const offset = digest[digest.length - 1]! & 0x0f;
  const binary =
    ((digest[offset]! & 0x7f) << 24) |
    ((digest[offset + 1]! & 0xff) << 16) |
    ((digest[offset + 2]! & 0xff) << 8) |
    (digest[offset + 3]! & 0xff);
  return (binary % 1_000_000).toString().padStart(6, "0");
}

/** Returns the code for a given time (mainly for tests and for generating the expected value). */
export function totpCodeAt(secretBase32: string, timeMs = Date.now()): string {
  return hotp(base32Decode(secretBase32), Math.floor(timeMs / 1000 / STEP_SECONDS));
}

/**
 * Checks a typed 6-digit code. `lastUsedStep` is the step stored after the previous successful login (or null).
 * On success returns the matched step; the caller MUST save it so the same code cannot be used twice.
 */
export function verifyTotp(
  secretBase32: string,
  code: string,
  lastUsedStep: number | null,
  timeMs = Date.now(),
): { ok: boolean; step: number | null } {
  const cleaned = code.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(cleaned)) return { ok: false, step: null };

  const secret = base32Decode(secretBase32);
  const currentStep = Math.floor(timeMs / 1000 / STEP_SECONDS);
  let matched: number | null = null;

  for (let step = currentStep - 1; step <= currentStep + 1; step++) {
    if (lastUsedStep !== null && step <= lastUsedStep) continue;
    if (constantTimeEqual(hotp(secret, step), cleaned)) matched = step;
  }
  return matched === null ? { ok: false, step: null } : { ok: true, step: matched };
}

/** Normalises a typed backup code so "ABCDE-12345", "abcde12345" and " abcde-12345 " are the same. */
function normalizeRecoveryCode(code: string): string {
  return code.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Makes `count` single-use backup codes. Show `plain` to the user ONCE; store only `hashes`. */
export function generateRecoveryCodes(count = 8): { plain: string[]; hashes: string[] } {
  const plain: string[] = [];
  for (let i = 0; i < count; i++) {
    const raw = crypto.randomBytes(5).toString("hex");
    plain.push(`${raw.slice(0, 5)}-${raw.slice(5)}`);
  }
  return { plain, hashes: plain.map((code) => hashToken(normalizeRecoveryCode(code))) };
}

/** Returns the index of the stored hash that matches the typed code, or -1. The caller must remove that hash after use. */
export function matchRecoveryCode(code: string, storedHashes: string[]): number {
  const candidate = hashToken(normalizeRecoveryCode(code));
  let found = -1;
  storedHashes.forEach((hash, index) => {
    if (constantTimeEqual(hash, candidate)) found = index;
  });
  return found;
}

// File: server/src/security/totp.ts
// End of file