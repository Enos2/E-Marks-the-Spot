<!--
  PROJECT: E Marks the Spot
  FILE: README.md  (repository root, next to the web, server and mobile folders)
  STATUS: UPDATED FILE - refreshed after collections, preferences, the E-Rank feed, ranked search, insights, tests, CI and the deployment documents.

  PURPOSE:
    The front page of the whole project: what E Marks the Spot is, how the three apps fit together, how to run everything on a new computer, what each setting means,
    how security and privacy are handled, and the rules anyone (human or AI tool) must follow when changing the code.

  DETAILED EXPLANATION:
    - Read it top to bottom once: "What it is", "Repository layout", "Quick start".
    - "Quick start" has the exact commands for Windows PowerShell. Developers and AI tools must also read server/docs/AI_HANDOFF.md and server/docs/FEATURE_NOTES.md.
    - To put the project on the internet, follow docs/DEPLOYMENT.md and tick docs/PRODUCTION_CHECKLIST.md.
    - "Rules for changing the code" is the short version of the handoff rules. Any AI tool must read it BEFORE editing a file.
    - Keep this file honest: when a feature ships or a command changes, update the "Status" and "Quick start" sections in the same change.
    - It contains NO secrets. Never paste real keys, passwords or connection strings into it.
-->

# E Marks the Spot

**Discover. Explore. Remember.** Mark the places you have been, keep the photos and stories, follow trails, join treasure hunts, and get help when you are lost.

E Marks the Spot is a website and a mobile app, with one shared server. People pin places as private or shared "marks" (with photos, a description and an optional footstep trail), follow other explorers, play GPS treasure hunts, and use an **"I am lost"** button that alerts trusted contacts and nearby volunteer helpers.

## What it is

| Area | What people can do |
| --- | --- |
| **Marks** | Pin a place with date, photos, tags, category and transport. Private by default. Optional "hide exact location" (others only ever see an approximate area). Record and share a footstep trail. Trash and restore. "On this day" memories. Revocable share links. |
| **Collections** | Named lists of marks ("Weekend in Naivasha"), private, friends-only or public. Save any mark you may see. Report and moderation for shared collections. |
| **Discover** | A ranked Home feed ("E-Rank": relevance, freshness, what people respond to, fairness for new creators, and "show less" controls), Following and Trending feeds, ranked search with typeahead and "did you mean", nearby, popular places, a full map. |
| **Social** | Follow (open or approve-first), friends (mutual follows), likes, comments with replies, reshares, blocks, reports, notifications (with per-kind switches) and push. |
| **Treasure hunts** | Create open or invite-only hunts with checkpoints, secret codes and photo proof. Play with GPS-verified finds, "warmer / colder" hints, a leaderboard and a group chat. Organisers, join codes and announcements. AI clue ideas. |
| **"I am lost"** | One button: alerts emergency contacts and opted-in helpers nearby. Helpers see only an approximate position until the person accepts help. Shows Kenyan emergency numbers (999, 112, 1199, 116, 1195). |
| **Creator Insights** | A private page showing how a member's own marks perform (counts only, never who), with friendly tips. |
| **AI assistant** | Claude-powered helper for using the app, trip plans, place tips and hunt ideas, in English or Swahili, with a daily limit per member. |
| **Admin panel** | Dashboard, users with ranked actions, reports, moderation (marks, hunts, collections), safety review, audit log, settings and maintenance. |
| **Themes** | Heritage, Sunrise and Midnight, plus Auto (follows the device). The choice follows the member's account. More can be added in one file. |

## Repository layout

```text
E-Marks-the-Spot/
├── README.md                  <- you are here
├── docs/
│   ├── DEPLOYMENT.md          how to put it on the internet, step by step
│   └── PRODUCTION_CHECKLIST.md  what to tick before launch
├── .github/workflows/ci.yml   automatic checks on every push (typecheck, tests, build)
├── server/                    Node + TypeScript API (Express 4, Postgres on Neon)
│   ├── db/migrations/         001 to 008 .sql files (never edit an applied one)
│   ├── docs/                  AI_HANDOFF.md, FEATURE_NOTES.md, RANKING.md (the content ranking design)
│   ├── scripts/doctor.ts      self-check of settings and database
│   ├── src/                   config, db, security, middleware, lib (ranking.ts ...), modules/<feature>/
│   ├── tests/                 unit tests and opt-in database privacy tests
│   └── Dockerfile             container image of the API
├── web/                       React 19 + Vite 6 + React Router 7 website (port 5173)
│   └── src/                   pages/*.page.tsx (auto-registered), components/, lib/, styles/
└── mobile/                    Expo (SDK 58) + Expo Router app: foundation done, screens in progress
```

## Tech stack

| Part | Technology |
| --- | --- |
| Server | Node 20+, Express 4, TypeScript (strict, CommonJS), PostgreSQL + PostGIS + citext (+ pg_trgm) on **Neon**, plain parameterised SQL (`pg`), `zod`, `pino`, `helmet`, Argon2id, JWT (HS256) |
| Auth | 15-minute access tokens, rotating opaque refresh tokens (website: httpOnly cookie; mobile: secure storage), TOTP two-factor (required for admins) |
| Photos | Cloudinary signed direct uploads (the server never handles the files) |
| Email | Resend (or "console" mode that prints emails in the server log) |
| Push | Expo push service |
| AI | Claude API, called only from the server |
| Web | React 19, Vite 6, React Router 7, Leaflet maps, a data-driven theme system |
| Mobile | Expo SDK 58, Expo Router, expo-secure-store, expo-location |
| Quality | Node's built-in test runner through `tsx`, GitHub Actions with a PostGIS test database |

## Quick start (Windows, PowerShell, VS Code)

Prerequisites: **Node.js 20 or newer**, **Git**, a free **Neon** account (https://neon.tech). Optional later: Cloudinary, Resend, an Anthropic API key.

### 1. Server

```powershell
cd server
npm install
Copy-Item .env.example .env
```

Fill in `server/.env` (see the table below). Generate the two secrets locally and paste them into `.env` only:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

The first command is for `JWT_ACCESS_SECRET`, the second for `FIELD_ENCRYPTION_KEY` (back this key up: if it is lost, encrypted columns cannot be read).

```powershell
npm run typecheck
npm run migrate
npm run seed:admin
npx tsx scripts/doctor.ts
npm run dev
```

`seed:admin` creates the first super admin from the `SEED_ADMIN_*` values; remove `SEED_ADMIN_PASSWORD` from `.env` afterwards. `scripts/doctor.ts` checks your settings and database and tells you what to fix. The server listens on `http://localhost:4000`; check it at `http://localhost:4000/health`.

### 2. Website

```powershell
cd web
npm install
Copy-Item .env.example .env
npm run dev
```

Open `http://localhost:5173`. The port is fixed because the server allows exactly that origin (CORS). Sign in with the super admin; admin accounts must set up two-factor login on first sign-in (scan the QR code with an authenticator app).

### 3. Mobile

```powershell
cd mobile
Set-Content .npmrc "legacy-peer-deps=true"
npm install
Copy-Item .env.example .env
npx expo start
```

Scan the QR code with Expo Go. On a real phone, `localhost` means the phone itself: set `EXPO_PUBLIC_API_URL` in `mobile/.env` to your computer's local network address (for example `http://192.168.1.20:4000`), and keep the phone and computer on the same Wi-Fi.

### 4. Tests

From the `server` folder: `npx tsx tests/run-all.ts` runs the unit tests. The database privacy tests are opt-in and best run against a Neon branch: see `server/tests/README.md`.

## Settings (environment variables)

Never commit a real `.env`. Each package has a `.env.example` listing everything; these are the ones you will touch first.

| File | Variable | What it is |
| --- | --- | --- |
| `server/.env` | `DATABASE_URL` | Neon connection string (must include `sslmode=require`) |
| | `CORS_ORIGINS` | Allowed website origins, exact, no trailing slash (default `http://localhost:5173,http://localhost:3000`) |
| | `JWT_ACCESS_SECRET` | Random secret, 32+ characters |
| | `FIELD_ENCRYPTION_KEY` | 64 hex characters; encrypts sensitive columns |
| | `APP_BASE_URL` | Public website address (used in email links); `https://` in production |
| | `ADMIN_REQUIRE_2FA` | Keep `true` |
| | `EMAIL_PROVIDER` | `console` (prints emails in the server log) or `resend` |
| | `CLOUDINARY_*`, `ANTHROPIC_API_KEY` | Optional: photo uploads and the AI assistant switch on when present |
| | `SEED_ADMIN_EMAIL`, `SEED_ADMIN_USERNAME`, `SEED_ADMIN_PASSWORD` | Used only by `npm run seed:admin` |
| `web/.env` | `VITE_API_URL` | Server address, `http://localhost:4000` locally |
| `mobile/.env` | `EXPO_PUBLIC_API_URL` | Server address reachable from the phone |
| | `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY` | Optional, for Google Maps on Android builds |

## Scripts

| Folder | Command | What it does |
| --- | --- | --- |
| `server` | `npm run dev` | Starts the API with automatic restart |
| | `npm run typecheck` | Checks all TypeScript without building |
| | `npm run build` / `npm start` | Compiles to `dist/` and runs it |
| | `npm run migrate` | Applies new SQL files from `db/migrations` (`migrate:prod` on the compiled build) |
| | `npm run seed:admin` | Creates the first super admin |
| | `npx tsx scripts/doctor.ts` | Self-check of settings, database, migrations and admin |
| | `npx tsx tests/run-all.ts` | Runs the automated tests (database tests need `TEST_DB=yes`) |
| `web` | `npm run dev` / `npm run build` / `npm run typecheck` | Dev server on port 5173, production build, type check |
| `mobile` | `npx expo start` / `npm run typecheck` | Starts Expo, checks TypeScript |

## Security and privacy design

- **Private by default.** Marks start private. The visibility rule lives in one place (`server/src/lib/visibility.ts`) and is used by every query, including feeds, search and suggestions. Things a person may not see answer **404**, never 403.
- **Hidden locations stay hidden.** Marks with "hide exact location" never appear in other people's map, nearby, ranking proximity or place-name search; their displayed position is shifted by a fixed, secret-derived offset (150 to 400 m) so it cannot be averaged out.
- **Hunt checkpoints.** The server never sends checkpoint coordinates to players. Finds are verified server-side (GPS accuracy, radius, secret code, anti-teleport check).
- **Help system.** Helpers see an approximate position until the person accepts. Emergency contact phone numbers and emails are encrypted in the database. Admins must confirm before viewing an exact location, and every view is logged.
- **Learning without watching.** The feed learns from anonymous hourly counters per mark (no user id). A member can see what the feed learned about them, pick interests, say "show less", and erase it.
- **Passwords and sessions.** Argon2id hashing, login lockout, rotating refresh tokens, two-factor for admins, tokens hashed in the database.
- **Admin safety.** Roles have ranks (support 30, moderator 50, admin 80, super admin 100). You can only act on people of strictly lower rank. Every admin action needs a reason and is written to the audit log.
- **No selling or sharing of location data.**

## Rules for changing the code (humans and AI tools)

1. **Read `server/docs/AI_HANDOFF.md` and `server/docs/FEATURE_NOTES.md` first** (and `server/docs/RANKING.md` before touching the feed).
2. **Every file is delivered in full** (no snippets, no diffs), starts with a comment block (project name, file path, STATUS: NEW or UPDATED, purpose, detailed explanation) and ends with a comment (file path and "End of file"). JSON files use `//` and `//end` keys.
3. **Never edit an applied migration.** Add the next numbered file in `server/db/migrations`.
4. **SQL uses parameters only** (`$1`, `$2`). Never build SQL from user input.
5. **Read settings only through `server/src/config/config.ts`.** Add any new setting to its schema and to `.env.example`.
6. **`web/src/lib/endpoints.ts` and `mobile/src/lib/endpoints.ts` must stay identical.** The newer API files (`collections-api.ts`, `preferences-api.ts`, `feed-api.ts`, `insights-api.ts`, `suggest-api.ts`, `admin-collections-api.ts`) will get identical copies in the mobile app: keep them in step.
7. **Web pages register themselves:** a `*.page.tsx` file in `web/src/pages` exports its route; do not edit `App.tsx` to add pages.
8. **Colours come from theme tokens** (`web/src/lib/themes.ts`), never hard-coded in components.
9. **Any change to visibility, blocking, location privacy, moderation or ranking must keep the tests green** and gets a new test.
10. **Never log or print secrets**, and never paste real keys into chat, code or this README.

## Status

| Part | State |
| --- | --- |
| Server | Complete and type-checked. Migrations 001 to 008. Automated tests written (unit and database). The first run against a real database is the current step: run `npx tsx scripts/doctor.ts`. |
| Website | Feature complete (marks, collections, map, explore with ranked search, ranked feeds, social, hunts, help button, AI assistant, insights, settings, admin panel, three themes). Needs real-data testing. |
| Mobile | Sign-in, register and tab foundation work. The feature screens are deferred. |
| Release | Dockerfile, CI workflow, deployment guide and production checklist are ready. Not deployed yet. |
| Later | Mobile screens, M-Pesa payments for premium features, scheduled jobs (digests, roll-ups), typo-tolerant search ranking, impression position-bias correction, error tracking, a shared store for rate limits (to run several server instances), WebSocket chat, SMS provider. |

## Troubleshooting

Run `npx tsx scripts/doctor.ts` in the `server` folder first: it finds most problems.

| Symptom | Likely cause and fix |
| --- | --- |
| Server stops with "Invalid environment configuration" | The message names the missing or weak variable. Fix `server/.env` and restart. |
| Browser shows a CORS error | `CORS_ORIGINS` must contain the exact website address, for example `http://localhost:5173`. Restart the server after changing it. |
| `npm run migrate` fails on an extension | In the Neon SQL editor run `CREATE EXTENSION IF NOT EXISTS postgis;` and `CREATE EXTENSION IF NOT EXISTS citext;`, then run it again. |
| First request is slow, then fast | Neon pauses idle free databases and wakes them on the first request. |
| `argon2` fails to install | Use Node 20 or 22 LTS. If it still fails, install the "Desktop development with C++" tools from Visual Studio Build Tools and run `npm install` again. |
| Mobile app cannot reach the server | Use your computer's network address in `EXPO_PUBLIC_API_URL`, not `localhost`. |
| Emails do not arrive in development | `EMAIL_PROVIDER=console` prints them in the server terminal. Copy the link from there. |

## License

No licence has been chosen yet, so all rights are reserved by default.

<!--
  File: README.md
  End of file
-->