/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/format.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Small helpers that turn data into friendly text for every page of the website: dates, "time ago", distances, durations, initials,
 *   and the emoji and labels used for mark categories, transport modes and visibility.
 *
 * DETAILED EXPLANATION:
 *   - formatDate / formatDateTime use the visitor's own language and time zone (Intl), so a date reads naturally in Nairobi or anywhere else.
 *   - timeAgo turns a time into "just now", "5 min ago", "3 days ago".
 *   - formatDistance shows metres under 1 km, otherwise kilometres. formatDuration shows "1 h 20 min".
 *   - CATEGORY_LABEL / TRANSPORT_LABEL / VISIBILITY_LABEL are the words shown in pickers and badges; categoryEmoji, transportEmoji and
 *     visibilityIcon give the matching symbols. Unknown values fall back to safe defaults, so a new server value never breaks a screen.
 *
 * AI NOTE: Keep this file free of React and of network calls so it stays easy to reuse (the mobile app has its own copy of the same ideas).
 */

export const CATEGORY_LABEL: Record<string, string> = {
  nature: "Nature",
  adventure: "Adventure",
  food: "Food",
  city: "City",
  culture: "Culture",
  event: "Event",
  general: "General",
};

const CATEGORY_EMOJI: Record<string, string> = {
  nature: "🌿",
  adventure: "🧗",
  food: "🍽️",
  city: "🏙️",
  culture: "🎭",
  event: "🎉",
  general: "📍",
};

export const TRANSPORT_LABEL: Record<string, string> = {
  walking: "Walking",
  running: "Running",
  cycling: "Cycling",
  motorbike: "Motorbike",
  car: "Car",
  matatu: "Matatu",
  bus: "Bus",
  train: "Train",
  boat: "Boat",
  flight: "Flight",
  other: "Other",
};

const TRANSPORT_EMOJI: Record<string, string> = {
  walking: "🚶",
  running: "🏃",
  cycling: "🚴",
  motorbike: "🏍️",
  car: "🚗",
  matatu: "🚐",
  bus: "🚌",
  train: "🚆",
  boat: "⛵",
  flight: "✈️",
  other: "➡️",
};

export const VISIBILITY_LABEL: Record<string, string> = {
  private: "Only me",
  friends: "Friends",
  public: "Everyone",
};

export const categoryEmoji = (category: string): string => CATEGORY_EMOJI[category] ?? "📍";
export const transportEmoji = (mode: string | null | undefined): string => (mode ? TRANSPORT_EMOJI[mode] ?? "➡️" : "");
export const visibilityIcon = (visibility: string): string => (visibility === "public" ? "🌍" : visibility === "friends" ? "👥" : "🔒");

function toDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDate(value: string | Date | null | undefined): string {
  const date = toDate(value);
  return date ? new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" }).format(date) : "";
}

export function formatDateTime(value: string | Date | null | undefined): string {
  const date = toDate(value);
  return date
    ? new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(date)
    : "";
}

export function timeAgo(value: string | Date | null | undefined): string {
  const date = toDate(value);
  if (!date) return "";
  const seconds = Math.round((Date.now() - date.getTime()) / 1000);
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} day${days === 1 ? "" : "s"} ago`;
  return formatDate(date);
}

export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(meters < 10_000 ? 1 : 0)} km`;
}

export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.round((total % 3600) / 60);
  if (hours === 0) return `${minutes} min`;
  return `${hours} h ${minutes} min`;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]![0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1]![0] ?? "") : "";
  return (first + last).toUpperCase();
}

/** A smaller version of a Cloudinary photo link (the server saves links ending with w_1600). */
export function thumbnailUrl(url: string, width = 640): string {
  return url.replace("w_1600", `w_${width}`);
}

// File: web/src/lib/format.ts
// End of file