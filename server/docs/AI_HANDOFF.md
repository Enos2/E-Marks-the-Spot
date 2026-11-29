<!--
PROJECT: E Marks the Spot
FILE: server/docs/AI_HANDOFF.md
STATUS: UPDATED FILE - rewritten for the finished server (all modules), the web and mobile foundations, and the next steps

PURPOSE:
  The briefing for ANY AI assistant (or human) continuing work on E Marks the Spot. Read this completely before touching code.

DETAILED EXPLANATION:
  Explains the project, the owner's non-negotiable rules for writing and delivering code, the technology, the folder map, every server module
  and what it does, the security and privacy rules that must never be broken, conventions, how to run everything, the current status, the
  ordered next steps, known limitations, and a session log that every AI must update at the end of its session.
-->

# E Marks the Spot - Handoff (READ FIRST)

## 1. What this project is
**E Marks the Spot** is a website + mobile app where people "mark" places they have visited as memories: exact location, optional footstep trail,
photos, description, transport mode. Marks are private by default and can be friends-only or public. There are likes, comments, reshares,
followers, treasure hunts with chat, an "I am lost" help system (emergency contacts + opted-in nearby helpers), AI support features, a
recommendation engine and ranked admins (support < moderator < admin < super_admin).
Owner: Enos Omondi Omenda (Kenya). Repo: https://github.com/Enos2/E-Marks-the-Spot.git

```
E-Marks-the-Spot/
  server/    backend API (Node + Express + TypeScript + Neon Postgres/PostGIS)   - FEATURE COMPLETE, not yet run against a real database
  web/       website (React + Vite + TypeScript)                                 - foundation only: sign in / register / my marks (empty)
  mobile/    mobile app (Expo + React Native + Expo Router)                      - foundation only: sign in / register / 4 tabs / find my location
```

## 2. THE OWNER'S NON-NEGOTIABLE RULES
**How code is written**
1. Output every file in FULL, even for a one-line change. No snippets, no diffs, no "rest unchanged", no zip files.
2. Top of every file: a comment with the PROJECT NAME (E Marks the Spot), the file path, a `STATUS` line (`NEW FILE` or `UPDATED FILE - what changed`),
   the PURPOSE and a DETAILED EXPLANATION of what the file does. Bottom of every file: a comment with the file path and `End of file`.
   (JSON cannot hold comments: package.json uses "//" and "//end" keys.)
3. Prefer large cohesive files with many related functions. Work in big batches. Avoid returning to the same file repeatedly: plan features so shared
   files are finalised once.
4. Think of the future: add what will be needed later now (for example the database schema for later modules was created up front).
5. Testing comes later, after the code exists.
**How files are delivered (the owner pastes everything by hand in VS Code, on Windows with PowerShell)**
6. For every NEW file or folder: first give the terminal command, THEN the code to paste. For an UPDATE: the full file marked `STATUS: UPDATED FILE`.
7. NEVER include commands that clear the terminal history (no clear, cls, Clear-Host).
8. The owner switches AI assistants because of usage limits. UPDATE the session log (section 11) at the end of every session.

## 3. Stack and decisions (do not change without the owner's approval)
- Node 20+, TypeScript strict, CommonJS, Express 4. Neon Postgres + PostGIS + citext; driver `pg`; plain parameterised SQL (no ORM).
- zod for validation, pino for logs, helmet, express-rate-limit (in-memory), Argon2id, JWT HS256 access tokens (15 min, carry only the user id),
  rotating opaque refresh tokens, TOTP 2FA implemented with node:crypto (no extra package).
- Photos: Cloudinary signed DIRECT uploads (the server never receives image bytes). Email: Resend over fetch (or "console" in development).
  Push: Expo push API over fetch. AI: Claude API over fetch, server-side only. NO extra npm packages beyond package.json.
- Web: React 19 + Vite + React Router. Mobile: Expo SDK 58 + Expo Router + expo-secure-store + expo-location.

## 4. Server map (server/src)
```
server.ts                       process entry, hourly maintenance job, graceful shutdown
app.ts                          Express app; ROUTE MOUNTS live here; 1 MB JSON only for /api/v1/marks
config/config.ts                env validation (zod) + logger. The ONLY place that reads process.env
db/database.ts                  pool, query(), withTransaction(), runMigrations() (+ CLI "npm run migrate")
db/seed-super-admin.ts          creates the first super_admin ("npm run seed:admin")
security/security-core.ts       Argon2id, JWT, token hashing, AES-GCM field encryption, sanitising, random fuzz (do NOT use for display)
security/totp.ts                TOTP codes, backup codes, replay protection
middleware/security-middleware.ts  helmet, CORS, origin guard, rate limits, validate(), errors, requireAuth/Admin/Permission, audit
lib/geo.ts                      coordinate schemas, distance, trail simplification, WKT builders, stableFuzz (fixed offset for hidden locations)
lib/pagination.ts               cursor pagination (time + id), applyCursor(), buildPage()
lib/visibility.ts               canViewMarkSql(), locationSearchableSql(), assertCanViewMark(), block helpers
lib/mark-view.ts                markSelectSql(), serializeMarks(): the ONE place marks become JSON (privacy shaping)
lib/notify.ts                   in-app notifications + Expo push
lib/mailer.ts                   emails (console or Resend)
lib/ai-client.ts                Claude API client, daily quota, moderation, settings cache
modules/auth      /auth            register, login (+2FA), refresh, logout, change/forgot/reset password, email verification, 2FA setup
modules/users     /users           profile, privacy, notifications, push tokens, devices, emergency contacts, helper mode, export, delete account
modules/marks     /marks           CRUD, trash/restore, bulk, nearby, map, search, trails, share links, stats, memories, meta
modules/media     /media           signed Cloudinary uploads, attach photos, avatar, reorder, delete (+ destroyCloudinaryAssets)
modules/social    /social          likes, comments (1 level of replies), reshares, follows/requests/friends, blocks, reports, feed
modules/hunts     /hunts           hunts, checkpoints, join/invite/requests, GPS-verified finds, hints, leaderboard, chat (polling)
modules/help      /help            "I am lost": alerts to contacts + nearby helpers, accept flow, emergency numbers
modules/ai        /ai              caption, place tips, lost-help (fixed emergency steps + AI), hunt ideas, trip plan, mark story, app chat
modules/recommendations /recommendations  home, for-you, trending, places, people, hunts, similar, categories
modules/admin     /admin, /meta    stats, users + ranked roles, reports, moderation, help review, audit, settings, maintenance; public meta
db/migrations: 001_init.sql (core), 002_features.sql (everything else), 003_help_accept.sql. NEVER edit an applied migration; add 004_...
```

## 5. SECURITY AND PRIVACY INVARIANTS - never break these
1. SQL: parameters only ($1, $2). Never concatenate user input into SQL. Column names in dynamic UPDATEs come from fixed whitelists in code.
2. Every route validates input with zod via validate(); body schemas use .strict().
3. Auth: requireAuth loads the role and rank from the DATABASE on every request. Never trust the token for roles.
4. Admin actions need all of: requireAuth + requireAdmin (router-level) -> requirePermission("<code>") -> rank check (canActOnRank: strictly higher, never self)
   -> recordAudit(). Roles can only be assigned strictly below the actor's rank. Admin accounts need 2FA (ADMIN_REQUIRE_2FA).
5. Visibility: every marks query uses canViewMarkSql(). Return 404 (never 403) for things the viewer may not see. Blocks hide everything both ways.
6. HIDDEN LOCATIONS: marks with hide_exact_location are (a) excluded from other people's nearby/map/places searches (locationSearchableSql),
   (b) shown with stableFuzz (fixed offset from an HMAC; NEVER random per request, it could be averaged away), (c) get no place name, trail or proximity boost.
   "Popular places" require at least 2 different people per place.
7. HELP: nearby helpers see only an approximate position until the requester accepts them; contacts see the exact position; push messages never contain
   coordinates or names; every admin detail view of an alert is audit-logged; helper mode is OFF by default.
8. HUNTS: checkpoint coordinates are NEVER sent to players. Finds are verified on the server (distance, GPS accuracy, speed, secret code, optional photo).
9. Never store raw tokens or passwords; never log them; never return password hashes, 2FA secrets, refresh tokens or other people's emails.
   Emergency contact phones/emails and 2FA secrets are AES-GCM encrypted (FIELD_ENCRYPTION_KEY; losing the key loses that data).
10. Errors never leak stack traces or SQL. Login errors are generic (no account enumeration); forgot-password always answers the same.
11. AI: the model receives only text the user typed (and their OWN mark details without hidden place names). No coordinates, no other users' data.
    Text goes inside <user_text> tags; output is shown as TEXT only. Emergency numbers are fixed in code, never AI-written.
12. Photos: only the user's own signed uploads can be attached. The original upload stays on Cloudinary under an unguessable name (delivery URLs strip EXIF).
13. CORS is an explicit allow-list (https in production). Cookies are httpOnly + SameSite=Strict (+ Secure in production).
14. Personal data is collected only to run the features, shared only with consent, exportable and deletable (users module).

## 6. Conventions
- IDs are UUIDs. API coordinates are { lat, lng }; in SQL ST_MakePoint(lng, lat) - LONGITUDE FIRST.
- Base path /api/v1. Error shape { error: { code, message, requestId, details? } }. Lists use cursor pagination { items, nextCursor }.
- asyncHandler for every async route. withTransaction for multi-step writes (counters change in the same transaction as the row they count).
- Static routes (e.g. /mine, /nearby) are registered ABOVE "/:id" routes.
- Soft delete marks/comments/hunts via deleted_at (30 days in trash, then purged by the maintenance job).

## 7. How to run (PowerShell, from the repo root)
```
cd server
npm install
Copy-Item .env.example .env     # fill DATABASE_URL (Neon pooled), JWT_ACCESS_SECRET, FIELD_ENCRYPTION_KEY, CORS_ORIGINS
npm run typecheck               # must print nothing
npm run migrate                 # applies db/migrations/*.sql
# put SEED_ADMIN_EMAIL / SEED_ADMIN_USERNAME / SEED_ADMIN_PASSWORD in .env, then:
npm run seed:admin              # then delete SEED_ADMIN_PASSWORD from .env
npm run dev                     # http://localhost:4000/health
```
Web: `cd web; npm install; npm run dev` (http://localhost:5173). Mobile: `cd mobile; npm install; npm run dev` (scan the QR code with Expo Go;
set EXPO_PUBLIC_API_URL to the PC's LAN IP). The first super admin must set up 2FA (setupToken flow in /auth/login) before the admin tools work.

## 8. STATUS
- DONE (typechecked, never run against a real database): all server modules above, migrations 001-003, security layer, scheduled maintenance.
- DONE (running): web foundation and mobile foundation (sign in, register, tabs, find my location).
- NOT DONE: server has not been executed with a real Neon database yet; no automated tests; web and mobile do not yet call the new endpoints.

## 9. NEXT STEPS (in order)
1. Server setup: Neon database, .env, migrate, seed super admin, `npm run dev`, call /health, register + login through the website.
2. Smoke-test the main flows with the apps or an HTTP client: marks (create, nearby, trail), media (sign -> upload to Cloudinary -> attach), social, hunts, help, admin.
3. Web and mobile: add endpoint wrappers to web/src/lib/api.ts and mobile/src/lib/api.ts (marksApi, mediaApi, socialApi, huntsApi, helpApi, usersApi, aiApi,
   recommendationsApi, adminApi), then screens in this order: Mark this spot (map + photos + trail), My marks, Feed/Explore, Profile/settings (privacy, contacts,
   helper mode, devices), Hunts (discover, play, chat), the "I am lost" button (always reachable), notifications + push registration, AI helpers, admin panel (web only),
   2FA setup/login screens, email verification and password reset pages.
4. Automated tests (the owner will say when): auth, visibility rules, hidden-location rules, hunts anti-cheat, help access rules.
5. Deployment: HTTPS host (Render/Railway/Fly), Neon pooled URL, production env (ADMIN_REQUIRE_2FA=true, EMAIL_PROVIDER=resend), CORS origins, backups.
6. Store release: final bundle ids in mobile/app.config.ts, Expo push credentials, privacy policy, Data Protection Act (Kenya) review.
7. Later: M-Pesa (Daraja) payments for premium/sponsored hunts, WebSocket chat, SMS (for emergency contacts without the app), safe check-in timers,
   video marks, Swahili translations, offline mark queue on mobile.

## 10. KNOWN LIMITATIONS
- Rate limiters are in memory (one server instance). Use a shared store (Redis) before running several instances.
- Hunt chat uses polling (GET /hunts/:id/chat?after=). Push for chat is not sent.
- Emergency contacts with only a phone number are returned to the app (the server has no SMS provider).
- Cloudinary originals remain after upload (unguessable name); delivery URLs strip metadata.
- Emergency numbers in modules/help/help.ts must be verified periodically.

## 11. SESSION LOG (append a new entry at the end of EVERY session - newest last)
- Session 1 (Claude): server foundation (config, db, security, auth, app), delivered in paste batches. Web and mobile foundations created and running.
- Session 2 (Claude): server features in batches 1-4: migrations 002 and 003, libs (geo, pagination, visibility, mark-view, notify, mailer, ai-client), totp,
  modules marks, media, users, social, hunts, help, ai, recommendations, admin; auth upgraded (2FA, email verification, password reset); app.ts mounts all;
  server.ts schedules maintenance; this handoff rewritten. Typechecked batch by batch; not yet run against a real database.

<!--
FILE: server/docs/AI_HANDOFF.md
End of file
-->