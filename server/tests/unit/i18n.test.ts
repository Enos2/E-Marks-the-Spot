/**
 * PROJECT: E Marks the Spot
 * FILE: server/tests/unit/i18n.test.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Unit tests for the English and Swahili interface: the translation engine, and the QUALITY of the Swahili dictionary (every {gap} kept, nothing empty, nothing accidentally left in English).
 *   These files live in the website folder; the test imports them directly because they are plain code without any browser dependency.
 *
 * DETAILED EXPLANATION:
 *   ENGINE: known text is translated, unknown text falls back to English, {gaps} are filled, unknown gaps stay visible, words like "constructor" are safe, and the first language is chosen correctly.
 *   DICTIONARY: for every entry the set of {gaps} in the English key equals the set in the Swahili text; no Swahili text is empty or has stray spaces at its ends; and a translation equal to its English key is
 *   allowed only for a short list of words that are the same in both languages (for example "Plus" or "Admin" style names).
 *
 * CONNECTS TO: ../../../web/src/lib/i18n-core.ts and ../../../web/src/lib/i18n-sw.ts.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { interpolate, pickInitialLang, translate } from "../../../web/src/lib/i18n-core";
import { SW_DICTIONARY } from "../../../web/src/lib/i18n-sw";

const gaps = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();
const SAME_IN_BOTH = new Set(["Plus"]);

describe("i18n engine", () => {
  const dict = { Home: "Mwanzo", "Hello {name}, you have {n} new": "Habari {name}, una {n} mpya" };

  it("translates known text and falls back to English for unknown text", () => {
    assert.equal(translate(dict, "Home"), "Mwanzo");
    assert.equal(translate(dict, "Nothing here"), "Nothing here");
  });

  it("fills in variables and leaves unknown variables visible", () => {
    assert.equal(translate(dict, "Hello {name}, you have {n} new", { name: "Amina", n: 3 }), "Habari Amina, una 3 mpya");
    assert.equal(interpolate("Hi {who}", {}), "Hi {who}");
    assert.equal(interpolate("Hi {who}"), "Hi {who}");
  });

  it("is safe against words that exist on every object", () => {
    for (const word of ["constructor", "toString", "__proto__", "hasOwnProperty"]) assert.equal(translate({}, word), word);
  });

  it("chooses the first language from the saved choice, then the browser, else English", () => {
    assert.equal(pickInitialLang("sw", "en-US"), "sw");
    assert.equal(pickInitialLang("en", "sw-KE"), "en");
    assert.equal(pickInitialLang(null, "sw-KE"), "sw");
    assert.equal(pickInitialLang(null, "fr-FR"), "en");
    assert.equal(pickInitialLang("klingon", undefined), "en");
  });
});

describe("Swahili dictionary quality", () => {
  const entries = Object.entries(SW_DICTIONARY);

  it("has entries", () => {
    assert.ok(entries.length > 100);
  });

  it("keeps every {gap} of the English text, no more and no fewer", () => {
    for (const [english, swahili] of entries) assert.deepEqual(gaps(swahili), gaps(english), `gaps differ for: ${english}`);
  });

  it("has no empty translations and no stray spaces", () => {
    for (const [english, swahili] of entries) {
      assert.ok(swahili.trim().length > 0, `empty translation for: ${english}`);
      assert.equal(swahili, swahili.trim(), `stray spaces in: ${english}`);
      assert.equal(english, english.trim(), `stray spaces in the key: ${english}`);
    }
  });

  it("leaves text identical to English only where that is intended", () => {
    for (const [english, swahili] of entries) if (swahili === english) assert.ok(SAME_IN_BOTH.has(english), `not translated: ${english}`);
  });
});

// File: server/tests/unit/i18n.test.ts
// End of file