<!--
  PROJECT: E Marks the Spot
  FILE: server/docs/FEATURE_NOTES.md
  STATUS: NEW FILE

  PURPOSE:
    An addendum to AI_HANDOFF.md. One short entry per feature that was added AFTER the original handoff was written, so developers and AI tools learn about new
    modules, tables and rules without anyone having to rewrite the big handoff document each time.

  DETAILED EXPLANATION:
    Read AI_HANDOFF.md first, then this file. Newest entries are at the bottom. When a feature is added, append an entry here (what, where, rules, gaps). Fold the entries
    into AI_HANDOFF.md only when that file is next rewritten for another reason.
-->

# Feature notes (addendum to AI_HANDOFF.md)

## Collections (migration 004)
- **What:** named lists of marks; private / friends / public like marks. Up to 50 collections per member, 500 marks per collection.
- **Server:** `src/modules/collections/collections.ts`, mounted at `/api/v1/collections`. Tables `collections` and `collection_marks` (migration `004_collections.sql`).
- **Privacy rules (do not break):**
  - Putting a mark in a collection never changes who can see the mark.
  - Every list of marks inside a collection is filtered with `canViewMarkSql`, and the mark count and cover photos on collection cards use the same filter.
  - Things the viewer cannot see answer 404.
- **Web:** `pages/collections.page.tsx`, `pages/collection-detail.page.tsx`, `components/{CollectionCard,CollectionForm,AddToCollection}.tsx`, `lib/collections-api.ts`, "Save to collection" button on the mark page, Collections tab on profiles.
- **Gaps:** not in the data export yet; cannot be reported yet (the reports module knows user, mark, comment, media); not in the mobile app yet.

## Account preferences (migration 005)
- **What:** theme stored on the account, notification switches (likes, comments/replies, reshares, follows, hunts) and a push on/off switch.
- **Server:** `src/modules/preferences/preferences.ts` at `/api/v1/preferences`; table `user_preferences` (migration `005_preferences.sql`); `src/lib/notify.ts` now filters recipients with these settings.
- **Rules (do not break):**
  - Types starting with `help.`, `moderation.`, `admin.` or `system.` are ALWAYS delivered and always pushed.
  - A member with no row has the defaults (everything on).
  - If the `user_preferences` table is missing, `notify.ts` logs a warning and delivers everything (it must never lose an alert).
  - `pushToUsers()` called directly (outside `notifyUsers`) does not check preferences.
- **Web:** `components/ThemeSync.tsx` (mounted in `main.tsx`), `pages/notification-settings.page.tsx` (`/settings/notifications`, linked from the Activity page), `lib/preferences-api.ts`.

<!--
  File: server/docs/FEATURE_NOTES.md
  End of file
-->