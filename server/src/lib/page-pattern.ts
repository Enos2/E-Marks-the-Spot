/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/lib/page-pattern.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Turns the address of a website page into a safe PATTERN before it is stored in a crash report, so no member names, ids or search words are ever kept. Pure code, unit-tested.
 *
 * DETAILED EXPLANATION:
 *   normalizePage("/marks/123e4567-...") gives "/marks/:id"; "/u/amina" gives "/u/:name"; "/places/lake-cafe-ab12cd" gives "/places/:name"; a long random-looking piece becomes ":token"; the query
 *   (after ?) and the hash (after #) are removed completely; at most 8 pieces and about 340 characters are kept. Ordinary pages like "/settings/notifications" stay as they are.
 *
 * USED BY: lib/error-capture.ts (captureClientError), tests/unit/page-pattern.test.ts.
 *
 * AI NOTE: Keep this file free of imports. When a new page has a name or id in its address, make sure normalizePage hides it (add the word before it to NAME_AFTER).
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NAME_AFTER = new Set(["u", "places", "shared", "unsubscribe"]);

export function normalizePage(raw: string): string {
  const path = (raw.split(/[?#]/)[0] ?? "").slice(0, 200);
  const parts = path.split("/").filter(Boolean).slice(0, 8);
  const out = parts.map((segment, index) => {
    if (UUID.test(segment) || /^\d{3,}$/.test(segment)) return ":id";
    if (NAME_AFTER.has(parts[index - 1] ?? "")) return ":name";
    if (/^[A-Za-z0-9_-]{24,}$/.test(segment)) return ":token";
    return segment.slice(0, 40);
  });
  return `/${out.join("/")}`;
}

// File: server/src/lib/page-pattern.ts
// End of file