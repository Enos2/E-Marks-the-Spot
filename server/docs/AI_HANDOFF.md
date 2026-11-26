<!--
File: server/docs/AI_HANDOFF.md
Purpose: Briefing for ANY AI assistant (or human) continuing work on the E Marks the Spot project. Read this completely before touching code.
Project: E Marks the Spot
STATUS: NEW FILE
-->

# E Marks the Spot - Handoff (READ FIRST)

## 1. What this project is
**E Marks the Spot** is a website + mobile app where people "mark" places they have visited as memories: exact location, optional footstep trail,
photos, description, transport mode. Marks can be private / friends / public, and get likes, comments and reshares. There are followers, a
recommendation algorithm, **treasure hunts** (open or invite-only, with chat), an **"I'm lost" help button** that alerts trusted contacts and
opted-in nearby users, **AI support**, and **ranked admins** (support < moderator < admin < super_admin). Owner: Enos Omondi Omenda (Kenya).

Repo: https://github.com/Enos2/E-Marks-the-Spot.git

```
E-Marks-the-Spot/
  server/    <- backend API (active now)
  web/       <- website (React) - NOT started, placeholder README only
  mobile/    <- mobile app (React Native / Expo) - NOT started, placeholder README only
```

Strategy: **backend first** (`server/`) until ~80% done, then web and mobile.
**Security and protection of people's data is the top priority.**

## 2. THE OWNER'S NON-NEGOTIABLE RULES
**How code is written**
1. **Always output every file in FULL**, even when only one line changed. **No snippets, no diffs, no "rest unchanged", no zip files.**
2. **Top of every file**: comment with the file location, the file's purpose, the project name (`E Marks the Spot`) and a `STATUS` line:
   `STATUS: NEW FILE` or `STATUS: UPDATED FILE - <what changed>`.
3. **Bottom of every file**: comment with the file location and `End of file`.
   (JSON cannot hold comments: `package.json` uses `"//"` and `"//end"` keys instead.)
4. Prefer **large, cohesive files (hundreds of lines)** with multiple related functions, to move fast.
5. Include **AI support** and **multiple ranked admin roles** in the design.
6. Testing is done later, after the code exists.

**How files are delivered (the owner pastes everything by hand in VS Code)**
7. For every NEW file or folder: first give the **terminal command** (PowerShell on Windows) for the owner to paste, THEN give the file's code to paste.
8. For an UPDATE: give the full file with `STATUS: UPDATED FILE` at the top.
9. **NEVER include commands that clear the terminal history** (no `clear`, `cls`, `Clear-Host`). The owner wants the history kept.
10. The owner switches between AI assistants because of usage limits. **Update section 9 (Session log) at the end of every session.**

## 3. Stack and decisions (already made - do not change without the owner's approval)
- Node 20+, **TypeScript (strict, CommonJS)**, Express 4
- **Neon Postgres** (serverless) with **PostGIS** + citext; driver `pg`; plain parameterised SQL (no ORM)
- Validation: **zod**. Logging: **pino**. Security headers: **helmet**. Rate limits: **express-rate-limit**
- Passwords: **Argon2id**. Access tokens: JWT HS256 (15 min, carry only the user id). Refresh tokens: opaque, rotating, hashed in DB
- AI: Claude API called **server-side only** (key in `ANTHROPIC_API_KEY`), model from `ANTHROPIC_MODEL`
- Planned clients: React website (`web/`) and React Native with Expo (`mobile/`), both talking to this API

## 4. Folder map (server/)
```
server/
  package.json, tsconfig.json, .env.example, .gitignore
  db/migrations/001_init.sql          <- schema (NEVER edit once applied; add 002_..., 003_...)
  docs/AI_HANDOFF.md                  <- this file
  src/
    server.ts                         <- process entry (listen, graceful shutdown)
    app.ts                            <- builds Express app; MODULE MOUNT POINTS live here
    config/config.ts                  <- env validation (zod) + logger. The ONLY place that reads process.env
    db/database.ts                    <- pool, query(), withTransaction(), runMigrations() (+ CLI "migrate")
    db/seed-super-admin.ts            <- creates the first super_admin ("npm run seed:admin")
    security/security-core.ts         <- hashing, JWT, token hashing, field encryption, sanitising, location fuzzing
    middleware/security-middleware.ts <- helmet/CORS/origin guard/rate limits/validate/errors/auth/RBAC/audit
    modules/auth/auth.ts              <- register, login, refresh, logout, logout-all, change-password, me
```
New feature = new folder `src/modules/<name>/<name>.ts` exporting a Router, mounted in `app.ts` at `/api/v1/<name>`.

## 5. SECURITY INVARIANTS - never break these
1. **SQL**: parameters only (`$1, $2`). Never concatenate user input into SQL.
2. **Every route** validates input with zod via `validate(schema, "body"|"query"|"params")`. Use `.strict()` on body schemas.
3. **Auth**: protected routes use `requireAuth`. Role and rank come from the DB (done inside `requireAuth`), never from the token.
4. **Admin actions** need all four: `requireAuth` -> `requirePermission("<code>")` -> `canActOnRank(actor.rank, target.rank)` -> `recordAudit(...)`.
   Nobody can act on a user of equal or higher rank. Only a super_admin assigns admin roles; roles are only assignable strictly below the actor's rank.
5. **Authorisation per resource**: always check ownership/visibility in the query itself (e.g. `WHERE id = $1 AND owner_id = $2`). Private marks must never leak.
   Blocked users must not see or interact with each other.
6. **Never** store raw refresh tokens, passwords or secrets. Never log them. Never return `password_hash`, `totp_secret_enc` or tokens in API responses beyond the auth endpoints.
7. **Location privacy**: marks default to `private`. If `hide_exact_location` is true, other users get `fuzzCoordinates()`, never the real point. The trail is never shown to others unless the owner explicitly shares it.
8. **Errors** must never leak stack traces, SQL or internal details (see `errorHandler`). Use `HttpError` for expected failures.
9. **Generic login errors** and timing equalisation (`burnPasswordCheck`) prevent account enumeration. Keep them.
10. Uploads: validate MIME type by content (magic bytes), enforce size limits, strip EXIF GPS data, store in object storage. Not built yet.
11. CORS is an explicit allow-list (`CORS_ORIGINS`), never `*`. Cookies are httpOnly + SameSite=Strict (+ Secure in production).
12. Treat all user text as untrusted. Clients must render it as text, never as HTML.
13. Personal data (especially location) is collected only to run the features, shared only with the user's consent, and deletable on request.

## 6. Conventions
- IDs are UUIDs. Coordinates in API: `{ lat, lng }`; in SQL: `ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography` (**longitude first**).
- API base path `/api/v1/...`. Error shape: `{ "error": { "code", "message", "requestId", "details?" } }`.
- Use `asyncHandler` for every async route. Use `withTransaction` for multi-step writes (e.g. insert comment + bump `comment_count`).
- Counters (`like_count`, etc.) change inside the same transaction as the row they count.
- Soft delete marks/comments via `deleted_at`; queries must filter `deleted_at IS NULL` and `moderation_status = 'ok'` where relevant.
- Rate limiters are in-memory. For multiple server instances switch to a shared store (e.g. Redis).

## 7. How to run (PowerShell, from the repo root)
```
cd server
npm install
Copy-Item .env.example .env   # then fill DATABASE_URL (Neon), JWT_ACCESS_SECRET, FIELD_ENCRYPTION_KEY, CORS_ORIGINS
npm run typecheck             # must pass with zero errors
npm run migrate               # applies db/migrations/*.sql to Neon
# set SEED_ADMIN_EMAIL / SEED_ADMIN_USERNAME / SEED_ADMIN_PASSWORD in .env, then:
npm run seed:admin            # then delete SEED_ADMIN_PASSWORD from .env
npm run dev                   # http://localhost:4000/health
```
Neon tip: use the **pooled** connection string for the app. If migrations complain about extensions, run `CREATE EXTENSION postgis; CREATE EXTENSION citext;` once in the Neon SQL editor.

## 8. STATUS AND NEXT STEPS
**Done (batch 1-4, foundation):** project config, env validation, Neon pool + migrations, full schema 001, security core, security middleware (RBAC, audit, rate limits), auth module, app + server entry, first-admin seed script, web/ and mobile/ placeholder folders.
**Important:** the foundation was written WITHOUT being compiled or run. First action: `npm install` then `npm run typecheck`, fix any errors, then `npm run migrate` and call `/health`.

**Next (in order):**
1. Run typecheck/migrate/health; fix issues.
2. **Admin 2FA (TOTP)** for all admin roles (add `otplib`; use `encryptField` for the secret; enforce on admin login). Currently NOT enforced.
3. `modules/marks`: create/read/update/delete marks, nearby search (PostGIS `ST_DWithin`), visibility rules, footstep trail upload, share link.
4. `modules/media`: photo upload, EXIF stripping, size/type checks, object storage (Cloudinary or S3).
5. `modules/social`: likes, comments, reshares, follows, blocks, reports, feed.
6. `modules/admin`: user management with ranks, create admin accounts (super_admin only), report handling, audit log viewer.
7. `modules/ai`: Claude-powered help, caption/description suggestions, content moderation assist. Key stays on the server; rate-limit per user.
8. `modules/hunts` + realtime chat (Socket.io): open/invite-only hunts, checkpoints verified by GPS radius + code/photo, anti-spoofing checks. Migration 002.
9. `modules/help` ("I'm lost"): tiered alerts (trusted contacts first, then opted-in nearby helpers), emergency numbers (999/112), abuse protection. Migration 003.
10. `modules/recommendations`: start simple (nearby + popularity + friends' activity + category), improve later.
11. Email verification and password reset (hashed single-use tokens), data export and account deletion (data-protection compliance).
12. Payments (M-Pesa Daraja) for premium and sponsored hunts - later.
13. Move on to `web/` and `mobile/` once the server is ~80% done.
14. Tests (owner will ask when ready), deployment hardening, backups.

## 9. Session log (append a new entry at the end of EVERY session - newest last)
- **Session 1 (Claude):** Wrote the server foundation (all files listed in section 4 plus package.json, tsconfig.json, .env.example, .gitignore) and delivered it to the owner in 4 paste batches. Added web/ and mobile/ placeholder folders. Not yet compiled or run.

<!--
File: server/docs/AI_HANDOFF.md
End of file
-->