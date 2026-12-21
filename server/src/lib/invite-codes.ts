/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/lib/invite-codes.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Making and reading invite codes for the invite-only (closed beta) sign-up. Pure code, unit-tested.
 *
 * DETAILED EXPLANATION:
 *   A code looks like EMTS-K7QD-9XPM: the prefix EMTS and two groups of 4 characters from an alphabet WITHOUT look-alike characters (no 0, O, 1, I). That is 32 to the power of 8 (about 1.1 million
 *   million) possible codes, so guessing is hopeless, and the sign-up check is also rate limited. generateInviteCode() uses the secure random generator of Node.
 *   normalizeInviteCode() accepts the usual ways people type a code (any case, spaces or dashes or none, with or without the EMTS prefix) and returns the standard form, or null when it cannot be a code.
 *
 * USED BY: modules/invites/invites.ts, tests/unit/invite-codes.test.ts.
 *
 * AI NOTE: Keep this file free of database and network imports. Never shorten the code or use a predictable generator.
 */
import { randomInt } from "node:crypto";

export const INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const PREFIX = "EMTS";

export function generateInviteCode(): string {
  const part = (): string => Array.from({ length: 4 }, () => INVITE_ALPHABET[randomInt(INVITE_ALPHABET.length)]).join("");
  return `${PREFIX}-${part()}-${part()}`;
}

export function normalizeInviteCode(input: string): string | null {
  const raw = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const body = raw.length === 12 && raw.startsWith(PREFIX) ? raw.slice(4) : raw.length === 8 ? raw : "";
  if (body.length !== 8 || [...body].some((ch) => !INVITE_ALPHABET.includes(ch))) return null;
  return `${PREFIX}-${body.slice(0, 4)}-${body.slice(4)}`;
}

// File: server/src/lib/invite-codes.ts
// End of file