<!--
  PROJECT: E Marks the Spot
  FILE: server/docs/RECENT_ADDITIONS.md
  STATUS: UPDATED FILE - adds the website crash reporting, the picture clean-up queue (migration 016), the verification tools, robots.txt and security.txt.

  PURPOSE:
    A handoff note for developers and AI tools: everything added AFTER server/docs/FEATURE_NOTES.md was last updated, with the rules that must not be broken. Read AI_HANDOFF.md, then FEATURE_NOTES.md,
    then this file. When the next full rewrite of FEATURE_NOTES.md happens, fold this file into it and delete this file.

  DETAILED EXPLANATION:
    Each entry says what the feature is, where the code is, and the RULES. Migrations 014 to 016 belong to this file; migrations up to 013 are described in FEATURE_NOTES.md.
-->

# Recent additions

## Real-run lessons (December 2026)
- The SERVER was run for real (typecheck clean, migrations applied on Neon, jobs running). The first WEB typecheck found errors, now fixed.
- **RULE:** any object type passed as `query` to `apiRequest` must be `type X = {...}`, NOT `interface X {...}`.
- **RULE:** `web/index.html` and `web/public/_headers.example` must use `Referrer-Policy: strict-origin-when-cross-origin`, NEVER `no-referrer`: OpenStreetMap's public map servers block tiles that arrive without a Referer ("403 Access blocked").
- `lib/endpoints.ts` `ReportTarget` still lacks "collection" and "business" (kept identical to the mobile copy); `components/admin/Reports.tsx` compares the report kind as plain text. Widen it in BOTH copies when that file is next opened.

## Business pictures (migration 014)
- `src/modules/business/business-images.ts`: a logo and up to 4 photos per listing, uploaded with the EXISTING signed-upload flow (media purpose `hunt`, so no media-module change), saved as PENDING, shown to the public only after a moderator approves AND only while the listing is public. Reject deletes the picture and its cloud copy and tells the owner. Routers `/api/v1/business-images` and `/api/v1/admin/business-images`. Table `business_media`.
- **RULES:** never accept a URL from the client (the delivery link is built from our own cloud name); never show a pending picture publicly; keep the PUBLIC condition in every public query.
- Web: `lib/business-images-api.ts`, `components/BusinessImageManager.tsx` (owner), `components/admin/BusinessImagesPanel.tsx`, `components/SponsorBanner.tsx` ("Sponsored by" on `hunt-detail.page.tsx`), logos on Places cards and logo plus gallery on the place page.

## Closed beta and member care (migration 015)
- **Consent record:** `src/modules/legal/legal.ts` (`/api/v1/legal`), table `terms_acceptances`, `TERMS_VERSION` constant. Bump it when the Terms or Privacy Policy change in a way members must accept again; `components/ConsentBanner.tsx` (mounted in `Layout.tsx`) then asks every member once. The register page records acceptance right after sign-up.
- **Invite-only sign-up:** `src/modules/invites/invites.ts` (`/api/v1/invites`, `/api/v1/admin/invites`), `src/lib/invite-codes.ts`, table `invite_codes`. Switch: `BETA_INVITE_REQUIRED=true`. The sign-up screen calls `POST /invites/check`, which puts the code in a short-lived httpOnly cookie (`emts_invite`); `betaGate` (registered in `app.ts` for `POST /api/v1/auth/register` only) claims the code atomically, then marks it used on any 2xx or releases it. The auth module itself is untouched. **RULES:** never log a code; keep claim/release/use atomic; the gate must stay before the auth router and after cookieParser and the JSON parser.
- **Support inbox:** `src/modules/support/support.ts` (`/api/v1/support`, `/api/v1/admin/support`), tables `support_tickets` and `support_messages`. Limits: 3 open and 5 new per day per member. Staff see the member's USERNAME only. A staff reply notifies the member (`system.support`). Needs `reports.read` to read and `reports.handle` to reply.
- **My data:** `src/modules/mydata/mydata.ts` (`/api/v1/my-data`): everything the newer features store about the caller. **RULE:** when a new feature stores personal data, add it here and to the Privacy Policy (`web/src/lib/legal-content.ts`).
- **Payment retention:** migration 015 changed `payments.user_id` to `ON DELETE SET NULL` (and nullable) so payment records survive account deletion, as the Privacy Policy says. Code that reads `payments.user_id` must tolerate NULL for old records.
- Web: `lib/launch-api.ts`, `pages/support.page.tsx` (`/support`), `pages/my-data.page.tsx` (`/settings/my-data`), `components/admin/CommunityPanel.tsx` (Admin -> Community: Support and Invites), legal pages `pages/legal.page.tsx` with texts in `lib/legal-content.ts` (a DRAFT until a lawyer reviews it; `LEGAL.draft`).
- Guides: `docs/BETA.md` (running the closed beta), `docs/LAUNCH_READINESS.md` (the gates to a public launch), `docs/BUSINESS.md`.

## Getting started and beta health (no migration)
- `src/modules/onboarding/onboarding.ts`: `GET /api/v1/onboarding` (steps computed from what the member really did) and `GET /api/v1/admin/beta/overview` (stats.read; numbers only). Web: `lib/onboarding-api.ts`, `components/GettingStarted.tsx` (Home), `components/admin/BetaHealth.tsx` (Admin -> Community).
- **RULE:** a new onboarding step needs a test in `tests/db/onboarding.test.ts` and a real page to send the member to.

## Website crash reporting (no migration)
- `web/src/components/ErrorBoundary.tsx` (friendly recovery screen, outermost wrapper in `main.tsx`), `web/src/lib/client-errors.ts` (reports render errors, script errors and unhandled promise failures; once per visit per error, at most 5 per visit), server `src/modules/client-errors/client-errors.ts` (`POST /api/v1/client-errors`, public, 10 per address per 10 minutes) and `captureClientError()` in `src/lib/error-capture.ts`. Reports appear in Admin -> Operations as "Web: ...", route `WEB /page/pattern`.
- **RULES:** a report holds NO personal data: the page address is reduced to a pattern by `src/lib/page-pattern.ts` (add a word to `NAME_AFTER` when a new page has a name in its address), the message is scrubbed, nothing about the visitor is stored. Keep `ErrorBoundary`'s fallback free of hooks and router components.

## Picture clean-up queue (migration 016)
- Database triggers on `mark_media` and `business_media` put the Cloudinary `public_id` of every deleted row (including cascade deletes from a deleted mark, listing or account) into `media_garbage`; the job `media-garbage` (every 15 minutes, `src/jobs/media-garbage.ts`) deletes those files from Cloudinary, skipping any file still in use.
- **RULES:** if another table stores a Cloudinary `public_id`, add the same trigger in a new migration. Avatars and hunt cover pictures have no `public_id` row of their own and are NOT covered yet. `destroyCloudinaryAssets` does not report failures (a rare leftover file is possible).

## Verification and launch tools (no migration)
- `verify.ps1` (repository root): one command that runs the type checks, unit tests and the doctor, optionally the database tests (`-WithDatabase`, on a Neon branch only, after typing YES) and the smoke test (`-Smoke`), and writes `verify-report.txt` with secrets hidden. `server/scripts/smoke.ts`: harmless GET checks of a running server (routes mounted, protected routes answer 401, security headers, CORS). Guide: `docs/TESTING.md`.
- `web/public/robots.txt` (keeps crawlers out of admin, API and settings; it is NOT security) and `web/public/.well-known/security.txt` (placeholders to fill in before launch).

## Still true gaps
- Rate limits and the feed cache are per server instance: run ONE instance for now.
- The report queue in `modules/admin/admin.ts` cannot act on collection or business reports (use Admin -> Moderation and Admin -> Businesses).
- `users.ts` export does not include collections or the newer data (use Settings -> My data, which does).
- Plus collection limits (`collectionsMax`, `collectionMarksMax`) are defined in `lib/entitlements.ts` but not enforced by the collections module.
- No Swahili interface, no installable web app (PWA) or browser push, no accessibility audit, no bundle splitting.
- The mobile app has no feature screens.
- Most automated tests have not been run by the owner yet (see LAUNCH_READINESS.md, Gate A, and docs/TESTING.md).

<!--
  File: server/docs/RECENT_ADDITIONS.md
  End of file
-->