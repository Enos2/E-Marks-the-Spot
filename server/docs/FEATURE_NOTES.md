<!--
  PROJECT: E Marks the Spot
  FILE: server/docs/FEATURE_NOTES.md
  STATUS: UPDATED FILE - adds the entry for the reliability tools (migration 011): the email retry queue, List-Unsubscribe and the built-in error tracker.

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
- **Unit tests (always run, no database):** passwords, tokens, field encryption, text hygiene, TOTP (RFC 6238 vectors) and recovery codes, distance and trail maths, location fuzzing, paging cursors, how a mark is shown to its owner versus a stranger, the ranking engine (including search), the job schedule and weekly email rules, the payment building blocks, and the reliability tools.
- **Database tests (opt-in):** set `TEST_DB=yes`. They create temporary users named `zt_...` and delete them afterwards. They check `canViewMarkSql`, `locationSearchableSql`, `canViewCollectionSql`, the feed, the impression counters, search privacy, insights, suggestions, the background jobs, the payment logic (with a FAKE provider), the email queue (with a FAKE sender), the error tracker and, over real HTTP, that private things answer 404 and hidden locations stay fuzzed. Run them against a Neon BRANCH, never against production data.
- **Rule:** any change to visibility, blocking, location privacy, moderation, ranking, payments or the email queue must keep these tests green (add a test for any new privacy or money rule).
- **tsconfig:** `tests/` is outside `src/`, so `npm run typecheck` does not check it. `tsx` runs it without type checking.
- **CI:** `.github/workflows/ci.yml` runs the typecheck and unit tests, the database tests against a PostGIS service container (after applying all migrations), and the web typecheck and build, on every push to main and every pull request.

## E-Rank: content ranking and feeds (migrations 007 and 008)
- **What:** the engine that decides what members see first. Read `server/docs/RANKING.md` before changing anything: it lists every formula, the reasons, the privacy guarantees and how to tune and measure.
- **Server:** `src/lib/ranking.ts` (PURE scoring, no database; unit-tested), `src/modules/feed/feed.ts` at `/api/v1/feed` (home, following, trending, search, events, "show less" feedback, interests and the picker, admin explain). Tables `user_interests`, `feed_feedback` and indexes (migration `007_feed_ranking.sql`); `mark_feed_hourly`, explicit-interest columns and trigram indexes (migration `008_feed_signals.sql`).
- **Rules (do not break):**
  - Every candidate query contains `canViewMarkSql`, and each page is fetched AGAIN with it (cached lists hold only ids).
  - A hidden-location mark never matches the "nearby" source and NEVER earns a proximity score.
  - **Search never matches or scores the place name of a hidden-location mark for anyone but its owner.**
  - Location from the request is rounded to about 1 km, used only inside the request, never stored or logged.
  - `mark_feed_hourly` and `mark_feed_daily` hold counts only: NEVER add a user id column. Own marks and invisible marks are not counted.
  - "Why" texts and any output never contain names of people or exact signals; friend engagement is used as a count only.
  - Marks with 2 or more open reports are excluded; the viewer's own marks are excluded from Home and Following (not from search).
  - Learned interests are visible and erasable only by their owner (`DELETE /feed/interests` sets `reset_at`; explicit picks stay).
- **Web:** `lib/feed-api.ts`, `lib/feed-events.ts` (batches impressions and opens every 15 seconds), `components/FeedMarkCard.tsx` (reason, "show less", impression and open tracking), `components/InterestPicker.tsx`, the Home page (`pages/home.page.tsx`) uses the feed, Explore -> Search uses ranked search, `pages/feed-preferences.page.tsx` (`/settings/feed`).
- **Gaps:** position bias in the appeal signal; the older `/recommendations` routes still exist (people suggestions); not in the mobile app yet.

## Creator Insights and search suggestions (no migration of their own)
- **Insights:** `src/modules/insights/insights.ts` at `/api/v1/insights` (`/overview?days=7|14|30`, `/marks/:markId`). The numbers are COUNTS about the caller's OWN marks: feed impressions and opens, likes, comments, reshares, saves (collections of OTHER people, number only) and new followers. The owner's own actions are ignored. Day boundaries use the time zone in `INSIGHTS_TZ` (Africa/Nairobi). Tips are generic advice and never reveal ranking weights.
  - **Views and opens source:** the last 13 days come from `mark_feed_hourly`; older days from `mark_feed_daily` (filled by the `feed-rollup` job). The two ranges are mutually exclusive (see `HOURLY_FROM` / `DAILY_UNTIL`); never make them overlap.
  - **Rules (do not break):** every query is scoped by `m.owner_id` = the caller; never return per-person data (who liked, saved or viewed); marks in the trash are ignored.
  - **Web:** `pages/insights.page.tsx` (`/insights`, menu item "Insights", generic icon until the next Layout edit), `lib/insights-api.ts`.
- **Suggestions:** `src/modules/suggest/suggest.ts` at `/api/v1/suggest?q=` returns tags (prefix), place names and titles (contains) from marks THE VIEWER MAY SEE, and "did you mean" from public tags and non-hidden place names (needs `pg_trgm`; null without it).
  - **Rule:** the place name of a hidden-location mark is suggested to its owner only.
  - **Web:** `components/SearchBox.tsx` (used by Explore -> Search), `lib/suggest-api.ts`.
- **Gaps:** direct page visits and shares are not counted in Insights.

## Background jobs and the weekly email summary (migration 009)
- **Runner:** `src/jobs/runner.ts` (schedule maths, the one-at-a-time lock, the scheduler), `src/jobs/jobs.ts` (the job list), started from `server.ts` (skipped when `NODE_ENV=test`). It checks every minute. Each run is recorded in `job_runs`. The LOCK is a unique partial index allowing one `running` row per job name (works behind connection poolers and across several server instances); a `running` row older than 30 minutes is treated as abandoned.
- **Jobs:** `feed-rollup` (hourly; complete Nairobi days of hourly counters into `mark_feed_daily`, idempotent with ON CONFLICT DO NOTHING), `feed-cleanup` (daily 01:00 UTC), `outbox-cleanup` and `error-cleanup` (daily 02:00 and 02:30 UTC), `weekly-digest` (Monday 06:00 UTC = 09:00 Nairobi). The older hourly maintenance in `server.ts` (`runMaintenance`) is unchanged.
- **Weekly email summary:** `src/jobs/digest.ts` (pure rendering, unsubscribe token and headers, queueing) and `src/modules/digest/digest.ts` at `/api/v1/digest`. RULES (do not break): OPT-IN (default off); only ACTIVE members with a VERIFIED email; at most one email per 6 days; never send an empty email (except the member's own "send a sample"); no other people's names or locations in the email; the unsubscribe token is an HMAC signed with `FIELD_ENCRYPTION_KEY` (nothing stored); the website's `/unsubscribe` page needs a button click before it calls the server (mail scanners).
- **Admin:** `src/modules/admin/admin-jobs.ts` at `/api/v1/admin/jobs` (needs `system.manage`; mounted BEFORE `/api/v1/admin` in `app.ts`); manual runs are audited (`admin.job_run_manual`). Web: `components/admin/JobsPanel.tsx` inside Admin -> Settings.
- **Web:** `pages/email-settings.page.tsx` (`/settings/email`, linked from notification settings), `pages/unsubscribe.page.tsx` (`/unsubscribe`, public), `lib/digest-api.ts`, `lib/admin-jobs-api.ts`.

## Plus memberships and M-Pesa payments (migration 010)
- **Read `docs/PAYMENTS.md` first.** Code: `src/payments/` (`config.ts` settings check, `plans.ts` plans and dates, `provider.ts` the provider interface and the SIMULATED provider, `mpesa.ts` Daraja client and pure helpers, `service.ts` ALL the money logic), `src/lib/entitlements.ts`, routes `src/modules/payments/payments.ts` (`/api/v1/payments`), `src/modules/plus/plus.ts` (`/api/v1/plus`), `src/modules/admin/admin-payments.ts` (`/api/v1/admin/payments`, `system.manage`, mounted BEFORE `/admin`). Tables `payments`, `payment_events`, `memberships` (migration `010_payments.sql`).
- **Modes:** `PAYMENTS_MODE=off|simulated|daraja`. Simulated is refused when `NODE_ENV=production`. Settings are read from the environment by `payments/config.ts` (it does NOT use `config/config.ts`; the new variables are not in `.env.example` yet: see docs/PAYMENTS.md).
- **RULES (do not break):**
  - Never credit a membership without a CONFIRMED success: a callback is only a hint; `handleMpesaCallback` asks the provider (`query`) first.
  - `applyResult` is idempotent, runs in one transaction with the payment row locked, checks the amount, and the M-Pesa receipt is UNIQUE (one receipt can never pay twice).
  - NEVER store a full phone number (only `phone_last4`), never log request bodies or tokens, never put a phone number in `payment_events`.
  - One pending payment per member (unique partial index): do not remove it.
  - Safety and privacy features are NEVER entitlements. `PERKS` lists only what is truly enforced today (90-day insights, CSV).
  - The request logger replaces the callback secret in the path by `[redacted]` (app.ts): keep it.
  - Payment receipts go through the email queue (see below), so they are retried.
- **Web:** `pages/plus.page.tsx` (`/plus`: plans, purchase with progress, receipts, extended insights and CSV download), `components/admin/PaymentsPanel.tsx` (Admin -> Payments), `lib/payments-api.ts`.
- **Gaps:** Daraja field names must be verified against the current Safaricom docs and tested in the SANDBOX; no automatic renewal (each purchase is one-off); `collectionsMax` and `collectionMarksMax` in entitlements are NOT enforced by the collections module yet; no refunds tool (handle with the M-Pesa portal and "Gift Plus"); sponsored hunts and business listings do not exist yet; not in the mobile app.

## Reliability: email queue, List-Unsubscribe and error tracker (migration 011)
- **Email queue:** `src/lib/outbox.ts` and table `email_outbox`. `queueEmail()` saves an email; the worker (`startOutboxWorker`, every 30 seconds, started from `server.ts`, skipped in tests) claims due messages with `FOR UPDATE SKIP LOCKED` (two instances never send the same email), sends them through `deliverEmail()` in `lib/mailer.ts`, retries temporary failures after 2, 10, 30, 120 and 480 minutes, and marks a message `dead` after 6 tries or at once for a permanent provider answer (4xx other than 408 and 429). A message stuck in `sending` for 10 minutes is requeued.
  - **Used by:** the weekly summary and Plus payment receipts. Sign-up verification, password reset and HELP ALERTS still use `sendEmail()` directly (they must be immediate): do not move help alerts into a queue.
  - **RULES (do not break):** the text and HTML are WIPED as soon as a message is sent or cancelled; never log email bodies or provider answer bodies; admin lists show recipients MASKED; test emails to `@test.invalid` are removed by `tests/db/test-helpers.ts` cleanup.
- **List-Unsubscribe:** the weekly summary carries it. With the optional environment variable `API_PUBLIC_URL` (the public https address of this API, no trailing slash) the header is the one-click form (`POST /api/v1/digest/one-click?token=...`, RFC 8058) plus `List-Unsubscribe-Post`; without it, a plain link to the website page. `API_PUBLIC_URL` is NOT in `.env.example` yet.
- **Error tracker:** `src/lib/error-capture.ts` and table `error_events`; `errorCapture` middleware in `app.ts` (just before `errorHandler`), process-level crashes in `server.ts`. Only UNEXPECTED errors (500 or no status) are captured, grouped by fingerprint (type, message with numbers and ids replaced, first code location), counted, and a resolved error that recurs is reopened. **RULES (do not break):** the message is SCRUBBED (emails, tokens, database addresses, URL query strings, long numbers); store NO request bodies, NO IP addresses and NO member ids; the route is the PATTERN; at most 60 captures per minute per server; capturing must never throw or slow a response.
- **Admin:** `src/modules/admin/admin-ops.ts` at `/api/v1/admin/ops` (needs `system.manage`; mounted BEFORE `/admin`): summary, "process now", dead emails (retry or cancel), error list and status. Web: `components/admin/OpsPanel.tsx` (Admin -> Operations), `lib/admin-ops-api.ts`. Retention jobs: `outbox-cleanup`, `error-cleanup`.
- **Gaps:** rate limits and the feed cache are still per server instance (the JOBS and the EMAIL QUEUE are safe with several instances); no alert is sent when errors spike or emails die (watch the Operations screen, or add an uptime check); `scripts/doctor.ts` does not report the queue backlog yet.

## Release preparation (no migration)
- `server/scripts/doctor.ts` (`npx tsx scripts/doctor.ts` from `server/`): checks environment variables (never prints secrets), payments settings, database connection, extensions, pending migrations, the super admin and stuck payments. Exit code 1 on any FAIL.
- `server/Dockerfile` and `server/.dockerignore`: container image (no secrets inside; migrations folder copied; `.env` excluded).
- `.github/workflows/ci.yml`: see "Automated tests" above.
- `docs/DEPLOYMENT.md`, `docs/PRODUCTION_CHECKLIST.md` and `docs/PAYMENTS.md`: how to deploy, what to tick before launch, and how payments work.
- `web/public/_redirects` (single-page-app routing) and `web/public/_headers.example` (security headers template, to be edited and renamed).
- **Gaps:** the rate limiters and the feed cache are in memory (per instance).

<!--
  File: server/docs/FEATURE_NOTES.md
  End of file
--><!--
  PROJECT: E Marks the Spot
  FILE: server/docs/FEATURE_NOTES.md
  STATUS: UPDATED FILE - adds the entry for the reliability tools (migration 011): the email retry queue, List-Unsubscribe and the built-in error tracker.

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
- **Unit tests (always run, no database):** passwords, tokens, field encryption, text hygiene, TOTP (RFC 6238 vectors) and recovery codes, distance and trail maths, location fuzzing, paging cursors, how a mark is shown to its owner versus a stranger, the ranking engine (including search), the job schedule and weekly email rules, the payment building blocks, and the reliability tools.
- **Database tests (opt-in):** set `TEST_DB=yes`. They create temporary users named `zt_...` and delete them afterwards. They check `canViewMarkSql`, `locationSearchableSql`, `canViewCollectionSql`, the feed, the impression counters, search privacy, insights, suggestions, the background jobs, the payment logic (with a FAKE provider), the email queue (with a FAKE sender), the error tracker and, over real HTTP, that private things answer 404 and hidden locations stay fuzzed. Run them against a Neon BRANCH, never against production data.
- **Rule:** any change to visibility, blocking, location privacy, moderation, ranking, payments or the email queue must keep these tests green (add a test for any new privacy or money rule).
- **tsconfig:** `tests/` is outside `src/`, so `npm run typecheck` does not check it. `tsx` runs it without type checking.
- **CI:** `.github/workflows/ci.yml` runs the typecheck and unit tests, the database tests against a PostGIS service container (after applying all migrations), and the web typecheck and build, on every push to main and every pull request.

## E-Rank: content ranking and feeds (migrations 007 and 008)
- **What:** the engine that decides what members see first. Read `server/docs/RANKING.md` before changing anything: it lists every formula, the reasons, the privacy guarantees and how to tune and measure.
- **Server:** `src/lib/ranking.ts` (PURE scoring, no database; unit-tested), `src/modules/feed/feed.ts` at `/api/v1/feed` (home, following, trending, search, events, "show less" feedback, interests and the picker, admin explain). Tables `user_interests`, `feed_feedback` and indexes (migration `007_feed_ranking.sql`); `mark_feed_hourly`, explicit-interest columns and trigram indexes (migration `008_feed_signals.sql`).
- **Rules (do not break):**
  - Every candidate query contains `canViewMarkSql`, and each page is fetched AGAIN with it (cached lists hold only ids).
  - A hidden-location mark never matches the "nearby" source and NEVER earns a proximity score.
  - **Search never matches or scores the place name of a hidden-location mark for anyone but its owner.**
  - Location from the request is rounded to about 1 km, used only inside the request, never stored or logged.
  - `mark_feed_hourly` and `mark_feed_daily` hold counts only: NEVER add a user id column. Own marks and invisible marks are not counted.
  - "Why" texts and any output never contain names of people or exact signals; friend engagement is used as a count only.
  - Marks with 2 or more open reports are excluded; the viewer's own marks are excluded from Home and Following (not from search).
  - Learned interests are visible and erasable only by their owner (`DELETE /feed/interests` sets `reset_at`; explicit picks stay).
- **Web:** `lib/feed-api.ts`, `lib/feed-events.ts` (batches impressions and opens every 15 seconds), `components/FeedMarkCard.tsx` (reason, "show less", impression and open tracking), `components/InterestPicker.tsx`, the Home page (`pages/home.page.tsx`) uses the feed, Explore -> Search uses ranked search, `pages/feed-preferences.page.tsx` (`/settings/feed`).
- **Gaps:** position bias in the appeal signal; the older `/recommendations` routes still exist (people suggestions); not in the mobile app yet.

## Creator Insights and search suggestions (no migration of their own)
- **Insights:** `src/modules/insights/insights.ts` at `/api/v1/insights` (`/overview?days=7|14|30`, `/marks/:markId`). The numbers are COUNTS about the caller's OWN marks: feed impressions and opens, likes, comments, reshares, saves (collections of OTHER people, number only) and new followers. The owner's own actions are ignored. Day boundaries use the time zone in `INSIGHTS_TZ` (Africa/Nairobi). Tips are generic advice and never reveal ranking weights.
  - **Views and opens source:** the last 13 days come from `mark_feed_hourly`; older days from `mark_feed_daily` (filled by the `feed-rollup` job). The two ranges are mutually exclusive (see `HOURLY_FROM` / `DAILY_UNTIL`); never make them overlap.
  - **Rules (do not break):** every query is scoped by `m.owner_id` = the caller; never return per-person data (who liked, saved or viewed); marks in the trash are ignored.
  - **Web:** `pages/insights.page.tsx` (`/insights`, menu item "Insights", generic icon until the next Layout edit), `lib/insights-api.ts`.
- **Suggestions:** `src/modules/suggest/suggest.ts` at `/api/v1/suggest?q=` returns tags (prefix), place names and titles (contains) from marks THE VIEWER MAY SEE, and "did you mean" from public tags and non-hidden place names (needs `pg_trgm`; null without it).
  - **Rule:** the place name of a hidden-location mark is suggested to its owner only.
  - **Web:** `components/SearchBox.tsx` (used by Explore -> Search), `lib/suggest-api.ts`.
- **Gaps:** direct page visits and shares are not counted in Insights.

## Background jobs and the weekly email summary (migration 009)
- **Runner:** `src/jobs/runner.ts` (schedule maths, the one-at-a-time lock, the scheduler), `src/jobs/jobs.ts` (the job list), started from `server.ts` (skipped when `NODE_ENV=test`). It checks every minute. Each run is recorded in `job_runs`. The LOCK is a unique partial index allowing one `running` row per job name (works behind connection poolers and across several server instances); a `running` row older than 30 minutes is treated as abandoned.
- **Jobs:** `feed-rollup` (hourly; complete Nairobi days of hourly counters into `mark_feed_daily`, idempotent with ON CONFLICT DO NOTHING), `feed-cleanup` (daily 01:00 UTC), `outbox-cleanup` and `error-cleanup` (daily 02:00 and 02:30 UTC), `weekly-digest` (Monday 06:00 UTC = 09:00 Nairobi). The older hourly maintenance in `server.ts` (`runMaintenance`) is unchanged.
- **Weekly email summary:** `src/jobs/digest.ts` (pure rendering, unsubscribe token and headers, queueing) and `src/modules/digest/digest.ts` at `/api/v1/digest`. RULES (do not break): OPT-IN (default off); only ACTIVE members with a VERIFIED email; at most one email per 6 days; never send an empty email (except the member's own "send a sample"); no other people's names or locations in the email; the unsubscribe token is an HMAC signed with `FIELD_ENCRYPTION_KEY` (nothing stored); the website's `/unsubscribe` page needs a button click before it calls the server (mail scanners).
- **Admin:** `src/modules/admin/admin-jobs.ts` at `/api/v1/admin/jobs` (needs `system.manage`; mounted BEFORE `/api/v1/admin` in `app.ts`); manual runs are audited (`admin.job_run_manual`). Web: `components/admin/JobsPanel.tsx` inside Admin -> Settings.
- **Web:** `pages/email-settings.page.tsx` (`/settings/email`, linked from notification settings), `pages/unsubscribe.page.tsx` (`/unsubscribe`, public), `lib/digest-api.ts`, `lib/admin-jobs-api.ts`.

## Plus memberships and M-Pesa payments (migration 010)
- **Read `docs/PAYMENTS.md` first.** Code: `src/payments/` (`config.ts` settings check, `plans.ts` plans and dates, `provider.ts` the provider interface and the SIMULATED provider, `mpesa.ts` Daraja client and pure helpers, `service.ts` ALL the money logic), `src/lib/entitlements.ts`, routes `src/modules/payments/payments.ts` (`/api/v1/payments`), `src/modules/plus/plus.ts` (`/api/v1/plus`), `src/modules/admin/admin-payments.ts` (`/api/v1/admin/payments`, `system.manage`, mounted BEFORE `/admin`). Tables `payments`, `payment_events`, `memberships` (migration `010_payments.sql`).
- **Modes:** `PAYMENTS_MODE=off|simulated|daraja`. Simulated is refused when `NODE_ENV=production`. Settings are read from the environment by `payments/config.ts` (it does NOT use `config/config.ts`; the new variables are not in `.env.example` yet: see docs/PAYMENTS.md).
- **RULES (do not break):**
  - Never credit a membership without a CONFIRMED success: a callback is only a hint; `handleMpesaCallback` asks the provider (`query`) first.
  - `applyResult` is idempotent, runs in one transaction with the payment row locked, checks the amount, and the M-Pesa receipt is UNIQUE (one receipt can never pay twice).
  - NEVER store a full phone number (only `phone_last4`), never log request bodies or tokens, never put a phone number in `payment_events`.
  - One pending payment per member (unique partial index): do not remove it.
  - Safety and privacy features are NEVER entitlements. `PERKS` lists only what is truly enforced today (90-day insights, CSV).
  - The request logger replaces the callback secret in the path by `[redacted]` (app.ts): keep it.
  - Payment receipts go through the email queue (see below), so they are retried.
- **Web:** `pages/plus.page.tsx` (`/plus`: plans, purchase with progress, receipts, extended insights and CSV download), `components/admin/PaymentsPanel.tsx` (Admin -> Payments), `lib/payments-api.ts`.
- **Gaps:** Daraja field names must be verified against the current Safaricom docs and tested in the SANDBOX; no automatic renewal (each purchase is one-off); `collectionsMax` and `collectionMarksMax` in entitlements are NOT enforced by the collections module yet; no refunds tool (handle with the M-Pesa portal and "Gift Plus"); sponsored hunts and business listings do not exist yet; not in the mobile app.

## Reliability: email queue, List-Unsubscribe and error tracker (migration 011)
- **Email queue:** `src/lib/outbox.ts` and table `email_outbox`. `queueEmail()` saves an email; the worker (`startOutboxWorker`, every 30 seconds, started from `server.ts`, skipped in tests) claims due messages with `FOR UPDATE SKIP LOCKED` (two instances never send the same email), sends them through `deliverEmail()` in `lib/mailer.ts`, retries temporary failures after 2, 10, 30, 120 and 480 minutes, and marks a message `dead` after 6 tries or at once for a permanent provider answer (4xx other than 408 and 429). A message stuck in `sending` for 10 minutes is requeued.
  - **Used by:** the weekly summary and Plus payment receipts. Sign-up verification, password reset and HELP ALERTS still use `sendEmail()` directly (they must be immediate): do not move help alerts into a queue.
  - **RULES (do not break):** the text and HTML are WIPED as soon as a message is sent or cancelled; never log email bodies or provider answer bodies; admin lists show recipients MASKED; test emails to `@test.invalid` are removed by `tests/db/test-helpers.ts` cleanup.
- **List-Unsubscribe:** the weekly summary carries it. With the optional environment variable `API_PUBLIC_URL` (the public https address of this API, no trailing slash) the header is the one-click form (`POST /api/v1/digest/one-click?token=...`, RFC 8058) plus `List-Unsubscribe-Post`; without it, a plain link to the website page. `API_PUBLIC_URL` is NOT in `.env.example` yet.
- **Error tracker:** `src/lib/error-capture.ts` and table `error_events`; `errorCapture` middleware in `app.ts` (just before `errorHandler`), process-level crashes in `server.ts`. Only UNEXPECTED errors (500 or no status) are captured, grouped by fingerprint (type, message with numbers and ids replaced, first code location), counted, and a resolved error that recurs is reopened. **RULES (do not break):** the message is SCRUBBED (emails, tokens, database addresses, URL query strings, long numbers); store NO request bodies, NO IP addresses and NO member ids; the route is the PATTERN; at most 60 captures per minute per server; capturing must never throw or slow a response.
- **Admin:** `src/modules/admin/admin-ops.ts` at `/api/v1/admin/ops` (needs `system.manage`; mounted BEFORE `/admin`): summary, "process now", dead emails (retry or cancel), error list and status. Web: `components/admin/OpsPanel.tsx` (Admin -> Operations), `lib/admin-ops-api.ts`. Retention jobs: `outbox-cleanup`, `error-cleanup`.
- **Gaps:** rate limits and the feed cache are still per server instance (the JOBS and the EMAIL QUEUE are safe with several instances); no alert is sent when errors spike or emails die (watch the Operations screen, or add an uptime check); `scripts/doctor.ts` does not report the queue backlog yet.

## Release preparation (no migration)
- `server/scripts/doctor.ts` (`npx tsx scripts/doctor.ts` from `server/`): checks environment variables (never prints secrets), payments settings, database connection, extensions, pending migrations, the super admin and stuck payments. Exit code 1 on any FAIL.
- `server/Dockerfile` and `server/.dockerignore`: container image (no secrets inside; migrations folder copied; `.env` excluded).
- `.github/workflows/ci.yml`: see "Automated tests" above.
- `docs/DEPLOYMENT.md`, `docs/PRODUCTION_CHECKLIST.md` and `docs/PAYMENTS.md`: how to deploy, what to tick before launch, and how payments work.
- `web/public/_redirects` (single-page-app routing) and `web/public/_headers.example` (security headers template, to be edited and renamed).
- **Gaps:** the rate limiters and the feed cache are in memory (per instance).

<!--
  File: server/docs/FEATURE_NOTES.md
  End of file
-->