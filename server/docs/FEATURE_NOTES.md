<!--
  PROJECT: E Marks the Spot
  FILE: server/docs/FEATURE_NOTES.md
  STATUS: UPDATED FILE - adds the entries for collection moderation/reports/export (migration 006) and the automated tests.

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
- **Gaps:** not in the mobile app yet.

## Account preferences (migration 005)
- **What:** theme stored on the account, notification switches (likes, comments/replies, reshares, follows, hunts) and a push on/off switch.
- **Server:** `src/modules/preferences/preferences.ts` at `/api/v1/preferences`; table `user_preferences` (migration `005_preferences.sql`); `src/lib/notify.ts` now filters recipients with these settings.
- **Rules (do not break):**
  - Types starting with `help.`, `moderation.`, `admin.` or `system.` are ALWAYS delivered and always pushed.
  - A member with no row has the defaults (everything on).
  - If the `user_preferences` table is missing, `notify.ts` logs a warning and delivers everything (it must never lose an alert).
  - `pushToUsers()` called directly (outside `notifyUsers`) does not check preferences.
- **Web:** `components/ThemeSync.tsx` (mounted in `main.tsx`), `pages/notification-settings.page.tsx` (`/settings/notifications`, linked from the Activity page), `lib/preferences-api.ts`.

## Collection moderation, reports and export (migration 006)
- **Moderation:** `collections.moderation_status` (`ok` / `hidden` / `removed`). `canViewCollectionSql` (exported from `collections.ts`) hides non-`ok` collections from everyone except the owner.
- **Moderators' tools:** `src/modules/admin/admin-collections.ts`, mounted by `collections.ts` at `/api/v1/collections/admin` (so `app.ts` did not change). Needs an admin role AND the `content.moderate` permission on every route (router-level guard; keep it).
  - PRIVATE collections are never listed to moderators (nobody else can see them).
  - Moderating closes the open reports about it, notifies the owner (`moderation.collection`, always delivered) and writes the audit entry `admin.collection_moderated`.
- **Reports:** `POST /api/v1/collections/:id/report`. Migration 006 widens `reports_target_type_check` to include `collection`. KNOWN GAP: `modules/admin/admin.ts` (report queue) was NOT changed. It lists collection reports (preview may be empty) but its "hide content" enforcement does not know collections, so moderators hide collections from Moderation -> Collections (the web Reports screen hides that option for collection reports). To fold this in properly, edit admin.ts when it is next opened.
- **Export:** `GET /api/v1/collections/export` returns the member's collections with the ids of the marks they may still see. The WEBSITE merges it into the downloaded JSON file ("Download my data"). KNOWN GAP: `POST /users/me/export` itself (users.ts) does not include collections; the merge happens in the browser (settings page). The mobile app must do the same until users.ts is changed.
- **Web:** Report button and moderation banner on `collection-detail.page.tsx`, a "Collections" tab in `components/admin/Moderation.tsx`, `lib/admin-collections-api.ts`.

## Automated tests (no new npm packages)
- **Where:** `server/tests/` (see `server/tests/README.md`). Uses Node's built-in test runner through `tsx`. Run from `server/`: `npx tsx tests/run-all.ts`.
- **Unit tests (always run, no database):** passwords, tokens, field encryption, text hygiene, TOTP (RFC 6238 vectors) and recovery codes, distance and trail maths, location fuzzing, paging cursors, and how a mark is shown to its owner versus a stranger.
- **Database tests (opt-in):** set `TEST_DB=yes`. They create temporary users named `zt_...` and delete them afterwards. They check `canViewMarkSql`, `locationSearchableSql`, `canViewCollectionSql` and, over real HTTP, that private things answer 404 and hidden locations stay fuzzed. Run them against a Neon BRANCH, never against production data.
- **Rule:** any change to visibility, blocking, location privacy or moderation must keep these tests green (add a test for any new privacy rule).
- **tsconfig:** `tests/` is outside `src/`, so `npm run typecheck` does not check it. `tsx` runs it without type checking.

<!--
  File: server/docs/FEATURE_NOTES.md
  End of file
-->