/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/feed-events.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Tells the server, in small batches, which marks were SHOWN to the member in a feed and which were OPENED, so the ranking can learn what people actually respond to.
 *
 * DETAILED EXPLANATION:
 *   - trackImpression(markId): called when a card has been mostly visible for about a second. Each mark is reported at most once per page visit.
 *   - trackOpen(markId): called when the member clicks a card.
 *   - The calls are collected and sent together every 15 seconds, and also when the tab is hidden (the member switches tab or closes it), up to 60 impressions and 20 opens per
 *     request. If sending fails nothing happens: this is only a learning signal and must never disturb the member.
 *   - The server stores only anonymous hourly counters per mark (no user id) and ignores the member's own marks.
 *   - Nothing is sent for visitors who are not signed in (the server would refuse).
 *
 * CONNECTS TO: lib/feed-api.ts (feedApi.events), components/FeedMarkCard.tsx.
 *
 * AI NOTE: Never block the interface on these calls and never show errors for them.
 */
import { feedApi } from "./feed-api";

const seen = new Set<string>();
const impressions = new Set<string>();
const opens = new Set<string>();
let timer: number | null = null;
let listening = false;

async function flush(): Promise<void> {
  const shown = [...impressions].slice(0, 60);
  const clicked = [...opens].slice(0, 20);
  for (const id of shown) impressions.delete(id);
  for (const id of clicked) opens.delete(id);
  if (shown.length === 0 && clicked.length === 0) return;
  try {
    await feedApi.events({ impressions: shown, opens: clicked });
  } catch {
    // A missed report is harmless.
  }
}

function schedule(): void {
  if (!listening && typeof document !== "undefined") {
    listening = true;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") void flush();
    });
  }
  if (timer !== null) return;
  timer = window.setTimeout(() => {
    timer = null;
    void flush();
  }, 15_000);
}

export function trackImpression(markId: string): void {
  if (seen.has(markId)) return;
  seen.add(markId);
  impressions.add(markId);
  schedule();
}

export function trackOpen(markId: string): void {
  opens.add(markId);
  schedule();
}

// File: web/src/lib/feed-events.ts
// End of file