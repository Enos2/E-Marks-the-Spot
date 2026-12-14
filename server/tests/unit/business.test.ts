/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/unit/business.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Unit tests (no database) for the business listing rules: cleaning text, web addresses from names, phone numbers, websites, when a listing is public and when an edit needs a new review.
 *
 * DETAILED EXPLANATION:
 *   SLUGS: accents and symbols are removed, the result is short, lower case, joined by single hyphens, and never empty.
 *   PHONES: Kenyan numbers in several forms (mobile, landline, +254, 254) become +254...; foreign numbers need a +; junk is refused.
 *   WEBSITES: a missing scheme is added, http is upgraded to https, "javascript:" and credentials are refused, and addresses without a dot or that are too long are refused.
 *   PUBLIC RULE: only an approved listing whose period has not ended is public; pending, rejected, suspended, expired and never-set periods are not.
 *   RE-REVIEW: changing the name, category, description, website, phone or location needs a new review; address text and opening hours do not.
 *   TEXT: control characters are removed, lines are collapsed, text keeps at most one blank line in a row, and long text is cut.
 *
 * CONNECTS TO: src/lib/business-rules.ts, src/payments/plans.ts (extendPeriod).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cleanLine, cleanText, isListed, needsReReview, normalizePhone, normalizeWebsite, slugify } from "../../src/lib/business-rules";
import { extendPeriod } from "../../src/payments/plans";

describe("slugify", () => {
  it("makes short, plain, hyphenated slugs", () => {
    assert.equal(slugify("Café Mombasa & Sons!"), "cafe-mombasa-sons");
    assert.equal(slugify("  Karura   Forest  Tours  "), "karura-forest-tours");
    assert.equal(slugify("Nyama Choma #1"), "nyama-choma-1");
  });

  it("never returns an empty slug, and cuts long names without a trailing hyphen", () => {
    assert.equal(slugify("!!!"), "place");
    assert.equal(slugify("日本語"), "place");
    const long = slugify("a".repeat(30) + " " + "b".repeat(30));
    assert.ok(long.length <= 40);
    assert.ok(!long.endsWith("-"));
  });
});

describe("phone numbers", () => {
  it("turns Kenyan numbers into +254 form", () => {
    for (const input of ["0712 345 678", "0712-345-678", "+254712345678", "254712345678", "(0712) 345678"]) assert.equal(normalizePhone(input), "+254712345678", input);
    assert.equal(normalizePhone("020 2345678"), "+254202345678", "a Nairobi landline");
  });

  it("accepts international numbers with a plus and refuses junk", () => {
    assert.equal(normalizePhone("+44 20 7946 0958"), "+442079460958");
    for (const input of ["", "abc", "12345", "442079460958", "0712345", "+1234567890123456", "07123x45678"]) assert.equal(normalizePhone(input), null, input);
  });
});

describe("websites", () => {
  it("adds a scheme and upgrades http to https", () => {
    assert.equal(normalizeWebsite("example.co.ke"), "https://example.co.ke/");
    assert.equal(normalizeWebsite("http://example.co.ke/menu"), "https://example.co.ke/menu");
    assert.equal(normalizeWebsite("  https://www.example.com/a?b=1 "), "https://www.example.com/a?b=1");
  });

  it("refuses dangerous or malformed addresses", () => {
    for (const input of ["", "javascript:alert(1)", "ftp://example.com", "https://user:pass@example.com", "localhost", "https://nodot", `https://example.com/${"a".repeat(250)}`, "not a url at all"]) {
      assert.equal(normalizeWebsite(input), null, input);
    }
  });
});

describe("public listings", () => {
  const now = new Date(Date.UTC(2026, 11, 9));
  const future = new Date(Date.UTC(2027, 0, 1));
  const past = new Date(Date.UTC(2026, 10, 1));

  it("is public only when approved and inside the listing period", () => {
    assert.equal(isListed("approved", future, now), true);
    assert.equal(isListed("approved", past, now), false, "period ended");
    assert.equal(isListed("approved", null, now), false, "no period set");
    for (const status of ["pending", "rejected", "suspended"]) assert.equal(isListed(status, future, now), false, status);
  });

  it("extends a listing period from the later of now and the end", () => {
    assert.equal(extendPeriod(null, now, 3).toISOString().slice(0, 10), "2027-03-09");
    assert.equal(extendPeriod(past, now, 1).toISOString().slice(0, 10), "2027-01-09");
    assert.equal(extendPeriod(future, now, 1).toISOString().slice(0, 10), "2027-02-01");
  });
});

describe("edits that need a new review", () => {
  it("requires review for important changes only", () => {
    for (const field of ["name", "category", "description", "website", "phone", "location"]) assert.equal(needsReReview([field]), true, field);
    assert.equal(needsReReview(["addressText"]), false);
    assert.equal(needsReReview(["openingHours"]), false);
    assert.equal(needsReReview(["addressText", "name"]), true);
    assert.equal(needsReReview([]), false);
  });
});

describe("text cleaning", () => {
  it("cleans lines and text", () => {
    assert.equal(cleanLine("  Hello\u0000   \n world\t! ", 50), "Hello world !");
    assert.equal(cleanLine("x".repeat(100), 10).length, 10);
    assert.equal(cleanText("Line one\r\n\r\n\r\n\r\nLine   two\u0007", 100), "Line one\n\nLine two");
    assert.equal(cleanText("x".repeat(100), 10).length, 10);
  });
});

// File: server/tests/unit/business.test.ts
// End of file