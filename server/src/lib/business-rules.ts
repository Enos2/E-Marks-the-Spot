/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/lib/business-rules.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The small, pure rules behind business listings: cleaning text, making a web address from a name, checking phone numbers and websites, deciding whether a listing is public and whether an edit needs a
 *   new review. No database and no network, so it is fast and fully unit-tested.
 *
 * DETAILED EXPLANATION:
 *   BUSINESS_CATEGORIES: food, stay, activity, guide, shop, transport, other.
 *   cleanLine / cleanText    remove control characters; a line is one line, text keeps line breaks (at most one blank line in a row).
 *   slugify                  "Café Mombasa & Sons!" -> "cafe-mombasa-sons" (letters and digits only, at most 40 characters, never empty).
 *   normalizePhone           Kenyan numbers in any usual form become +254..., other international numbers must start with +, anything else is refused (null).
 *   normalizeWebsite         must be a real-looking address; credentials are refused; http is upgraded to https; at most 200 characters. "javascript:..." and other schemes are refused.
 *   isListed                 a listing is PUBLIC only when it is approved AND its listing period has not ended.
 *   needsReReview            changing the name, category, description, website, phone or location of an approved listing sends it back for review (so an approved business cannot be swapped for another);
 *                            changing the address text or the opening hours does not.
 *
 * USED BY: modules/business/business.ts, modules/admin/admin-business.ts, tests/unit/business.test.ts.
 *
 * AI NOTE: Keep this file free of database and network imports. Never allow a non-https website to be stored: the database also checks it.
 */

export const BUSINESS_CATEGORIES = ["food", "stay", "activity", "guide", "shop", "transport", "other"] as const;
export type BusinessCategory = (typeof BUSINESS_CATEGORIES)[number];

export const MAJOR_FIELDS = ["name", "category", "description", "website", "phone", "location"] as const;

export function cleanLine(value: string, max: number): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

export function cleanText(value: string, max: number): string {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
}

export function slugify(name: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return base || "place";
}

export function normalizePhone(input: string): string | null {
  const cleaned = input.replace(/[\s\-().]/g, "");
  if (!/^\+?\d{7,15}$/.test(cleaned)) return null;
  if (/^0\d{9}$/.test(cleaned)) return `+254${cleaned.slice(1)}`;
  if (/^254\d{9}$/.test(cleaned)) return `+${cleaned}`;
  return cleaned.startsWith("+") ? cleaned : null;
}

export function normalizeWebsite(input: string): string | null {
  let value = input.trim();
  if (!value) return null;
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  if (!url.hostname.includes(".") || url.hostname.length > 100) return null;
  url.protocol = "https:";
  const out = url.toString();
  return out.length <= 200 ? out : null;
}

export function isListed(status: string, listedUntil: Date | null, now: Date = new Date()): boolean {
  return status === "approved" && listedUntil !== null && listedUntil.getTime() > now.getTime();
}

export function needsReReview(changedFields: string[]): boolean {
  return changedFields.some((field) => (MAJOR_FIELDS as readonly string[]).includes(field));
}

// File: server/src/lib/business-rules.ts
// End of file