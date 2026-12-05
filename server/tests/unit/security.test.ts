/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/unit/security.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Unit tests (no database) for the security building blocks: passwords, access tokens, opaque tokens, field encryption, text cleaning, location fuzzing, two-factor codes and backup codes.
 *
 * DETAILED EXPLANATION:
 *   - PASSWORDS: hashes are Argon2id; the right password verifies, a wrong one does not; the policy refuses short, common, repeated, single-kind passwords and ones containing the username or email name.
 *   - ACCESS TOKENS: a token we signed verifies; a token with a changed payload, one signed with another key, and an unsigned "alg none" token are all refused.
 *   - ENCRYPTION: round trip works, the same text encrypts differently each time, and any tampering makes decryption fail.
 *   - TEXT: control characters are removed, long runs of blank lines are shortened, text is trimmed and capped.
 *   - TWO-FACTOR: the official RFC 6238 test values produce the expected 6-digit codes, a code works once (the used step is remembered), bad formats are refused, and backup codes
 *     match in any typing style but only once the right one is used.
 *   If one of these fails, a core protection of the app is broken: find out why before changing the test.
 *
 * CONNECTS TO: src/security/security-core.ts, src/security/totp.ts.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { describe, it } from "node:test";
import jwt from "jsonwebtoken";
import { haversineMeters } from "../../src/lib/geo";
import {
  checkPasswordPolicy,
  constantTimeEqual,
  decryptField,
  encryptField,
  fuzzCoordinates,
  generateOpaqueToken,
  hashPassword,
  hashToken,
  isUuid,
  sanitizeUserText,
  signAccessToken,
  verifyAccessToken,
  verifyPassword,
} from "../../src/security/security-core";
import { base32Decode, base32Encode, generateRecoveryCodes, generateTotpSecret, matchRecoveryCode, totpCodeAt, verifyTotp } from "../../src/security/totp";

describe("passwords", () => {
  it("hashes with Argon2id and verifies only the right password", async () => {
    const hash = await hashPassword("Correct-Horse-42");
    assert.ok(hash.startsWith("$argon2id$"), "expected an Argon2id hash");
    assert.equal(await verifyPassword(hash, "Correct-Horse-42"), true);
    assert.equal(await verifyPassword(hash, "Correct-Horse-43"), false);
  });

  it("refuses weak passwords with a clear message", () => {
    assert.ok(checkPasswordPolicy("short1A"), "too short");
    assert.ok(checkPasswordPolicy("Password123"), "too common");
    assert.ok(checkPasswordPolicy("aaaaaaaaaaaa"), "one repeated character");
    assert.ok(checkPasswordPolicy("abcdefghijkl"), "only one kind of character");
    assert.ok(checkPasswordPolicy("x".repeat(129) + "1A"), "too long");
  });

  it("refuses passwords that contain the username or the email name", () => {
    assert.ok(checkPasswordPolicy("Sunshine-2024-xx", { username: "sunshine" }));
    assert.ok(checkPasswordPolicy("Wanjiku-Rocks-77", { email: "wanjiku@example.com" }));
  });

  it("accepts a good password", () => {
    assert.equal(checkPasswordPolicy("Tr1cky-Zebra-42", { username: "amina", email: "amina@example.com" }), null);
  });
});

describe("access tokens", () => {
  const userId = crypto.randomUUID();

  it("round-trips the user id", () => {
    assert.deepEqual(verifyAccessToken(signAccessToken(userId)), { userId });
  });

  it("refuses a token whose payload was changed", () => {
    const [header, payload, signature] = signAccessToken(userId).split(".") as [string, string, string];
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<string, unknown>;
    claims["sub"] = crypto.randomUUID();
    const forged = [header, Buffer.from(JSON.stringify(claims)).toString("base64url"), signature].join(".");
    assert.equal(verifyAccessToken(forged), null);
  });

  it("refuses a token signed with another key", () => {
    const token = jwt.sign({}, "x".repeat(48), { algorithm: "HS256", subject: userId });
    assert.equal(verifyAccessToken(token), null);
  });

  it("refuses an unsigned 'alg none' token", () => {
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const unsigned = `${encode({ alg: "none", typ: "JWT" })}.${encode({ sub: userId })}.`;
    assert.equal(verifyAccessToken(unsigned), null);
  });

  it("refuses garbage", () => {
    assert.equal(verifyAccessToken("not-a-token"), null);
    assert.equal(verifyAccessToken(""), null);
  });
});

describe("opaque tokens and helpers", () => {
  it("makes long, unique tokens and hashes them to 64 hex characters", () => {
    const a = generateOpaqueToken();
    const b = generateOpaqueToken();
    assert.ok(a.length >= 60);
    assert.notEqual(a, b);
    assert.match(hashToken(a), /^[0-9a-f]{64}$/);
    assert.equal(hashToken(a), hashToken(a));
    assert.notEqual(hashToken(a), hashToken(b));
  });

  it("compares in constant time and checks lengths", () => {
    assert.equal(constantTimeEqual("abc", "abc"), true);
    assert.equal(constantTimeEqual("abc", "abd"), false);
    assert.equal(constantTimeEqual("abc", "abcd"), false);
  });

  it("recognises UUIDs", () => {
    assert.equal(isUuid(crypto.randomUUID()), true);
    assert.equal(isUuid("12345"), false);
    assert.equal(isUuid(null), false);
  });
});

describe("field encryption", () => {
  it("round-trips and uses a fresh random value every time", () => {
    const secret = "+254712345678";
    const one = encryptField(secret);
    const two = encryptField(secret);
    assert.notEqual(one, two);
    assert.ok(one.startsWith("v1."));
    assert.equal(decryptField(one), secret);
    assert.equal(decryptField(two), secret);
  });

  it("fails when the encrypted text is tampered with", () => {
    const parts = encryptField("private contact").split(".");
    const data = parts[3] as string;
    parts[3] = (data[0] === "A" ? "B" : "A") + data.slice(1);
    assert.throws(() => decryptField(parts.join(".")));
  });

  it("refuses an unknown format", () => {
    assert.throws(() => decryptField("v9.a.b.c"));
    assert.throws(() => decryptField("garbage"));
  });
});

describe("text hygiene", () => {
  it("removes control characters, shortens blank lines and trims", () => {
    assert.equal(sanitizeUserText("  hello\u0000 world \n\n\n\n x  ", 100), "hello world \n\n x");
  });

  it("caps the length", () => {
    assert.equal(sanitizeUserText("abcdef", 3), "abc");
  });
});

describe("coordinate fuzzing (random)", () => {
  it("never moves a point further than the maximum", () => {
    const origin = { lat: -1.2921, lng: 36.8219 };
    for (let i = 0; i < 60; i++) {
      const moved = fuzzCoordinates(origin.lat, origin.lng, 300);
      assert.ok(haversineMeters(origin, moved) <= 302, "moved too far");
    }
  });
});

describe("two-factor codes", () => {
  // RFC 6238 test secret: the ASCII text "12345678901234567890".
  const rfcSecret = base32Encode(Buffer.from("12345678901234567890"));

  it("matches the official RFC 6238 test values (6-digit form)", () => {
    assert.equal(totpCodeAt(rfcSecret, 59_000), "287082");
    assert.equal(totpCodeAt(rfcSecret, 1_111_111_109_000), "081804");
  });

  it("base32 round-trips", () => {
    const bytes = crypto.randomBytes(20);
    assert.deepEqual(base32Decode(base32Encode(bytes)), bytes);
  });

  it("accepts the current code once and refuses a reused step", () => {
    const secret = generateTotpSecret();
    const now = Date.now();
    const code = totpCodeAt(secret, now);
    const first = verifyTotp(secret, code, null, now);
    assert.equal(first.ok, true);
    assert.equal(first.step, Math.floor(now / 30_000));
    assert.equal(verifyTotp(secret, code, first.step, now).ok, false);
  });

  it("accepts one step of clock drift but not two", () => {
    const secret = generateTotpSecret();
    const now = Date.now();
    assert.equal(verifyTotp(secret, totpCodeAt(secret, now - 30_000), null, now).ok, true);
    assert.equal(verifyTotp(secret, totpCodeAt(secret, now + 60_000), null, now).ok, false);
  });

  it("refuses wrong, malformed and empty codes", () => {
    const secret = generateTotpSecret();
    const now = Date.now();
    const right = totpCodeAt(secret, now);
    const wrong = ((Number(right) + 1) % 1_000_000).toString().padStart(6, "0");
    assert.equal(verifyTotp(secret, wrong, null, now).ok, false);
    assert.equal(verifyTotp(secret, "12345", null, now).ok, false);
    assert.equal(verifyTotp(secret, "abcdef", null, now).ok, false);
    assert.equal(verifyTotp(secret, "", null, now).ok, false);
  });

  it("ignores spaces typed inside the code", () => {
    const secret = generateTotpSecret();
    const now = Date.now();
    const code = totpCodeAt(secret, now);
    assert.equal(verifyTotp(secret, `${code.slice(0, 3)} ${code.slice(3)}`, null, now).ok, true);
  });
});

describe("backup codes", () => {
  it("makes unique codes and matches them in any typing style", () => {
    const { plain, hashes } = generateRecoveryCodes(8);
    assert.equal(plain.length, 8);
    assert.equal(new Set(plain).size, 8);
    assert.equal(hashes.length, 8);
    assert.equal(matchRecoveryCode(plain[3] as string, hashes), 3);
    assert.equal(matchRecoveryCode((plain[5] as string).toUpperCase().replace("-", ""), hashes), 5);
    assert.equal(matchRecoveryCode(` ${plain[0]} `, hashes), 0);
  });

  it("does not match a wrong code", () => {
    const { hashes } = generateRecoveryCodes(4);
    assert.equal(matchRecoveryCode("aaaaa-bbbbb", hashes), -1);
  });
});

// File: server/tests/unit/security.test.ts
// End of file