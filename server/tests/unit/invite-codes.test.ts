/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/unit/invite-codes.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Unit tests (no database) for invite codes: they are well-formed and unambiguous, the usual ways of typing a code are understood, and bad input is refused.
 *
 * DETAILED EXPLANATION:
 *   200 generated codes all match EMTS-XXXX-XXXX, use only the allowed alphabet (no 0, O, 1, I) and are different from each other; a code in any case, with spaces, without dashes, with or without
 *   the prefix is understood and written in the standard form; a body that itself starts with EMTS is handled; wrong lengths and look-alike characters are refused; every generated code survives
 *   being read back.
 *
 * CONNECTS TO: src/lib/invite-codes.ts.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { INVITE_ALPHABET, generateInviteCode, normalizeInviteCode } from "../../src/lib/invite-codes";

describe("invite codes", () => {
  it("generates well-formed, unambiguous, different codes", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const code = generateInviteCode();
      assert.match(code, /^EMTS-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
      for (const ch of code.slice(5).replace("-", "")) assert.ok(INVITE_ALPHABET.includes(ch));
      assert.ok(!/[O0I1]/.test(code.slice(5)), "no look-alike characters");
      seen.add(code);
    }
    assert.ok(seen.size > 195);
  });

  it("accepts the usual ways of typing a code", () => {
    for (const input of ["EMTS-ABCD-EFGH", "emts abcd efgh", " emtsabcdefgh ", "abcd-efgh", "ABCDEFGH", "EMTS-ABCD-EFGH\n"]) assert.equal(normalizeInviteCode(input), "EMTS-ABCD-EFGH", input);
  });

  it("handles a code body that itself starts with EMTS", () => {
    assert.equal(normalizeInviteCode("EMTSABCD"), "EMTS-EMTS-ABCD");
    assert.equal(normalizeInviteCode("EMTS-EMTS-ABCD"), "EMTS-EMTS-ABCD");
  });

  it("refuses wrong lengths and look-alike characters", () => {
    for (const input of ["", "EMTS-ABC-DEFG", "EMTS-ABCD-EFGHI", "EMTS-ABCD-EFG0", "EMTS-ABCD-EFGI", "ABCDEFG", "!!!!"]) assert.equal(normalizeInviteCode(input), null, input);
  });

  it("round-trips every generated code", () => {
    for (let i = 0; i < 100; i++) {
      const code = generateInviteCode();
      assert.equal(normalizeInviteCode(code), code);
    }
  });
});

// File: server/tests/unit/invite-codes.test.ts
// End of file