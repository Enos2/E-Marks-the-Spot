<!--
  PROJECT: E Marks the Spot
  FILE: docs/DEPLOYMENT.md
  STATUS: NEW FILE

  PURPOSE:
    A step-by-step guide to put E Marks the Spot on the internet: the database, the server, the website, email, photos and monitoring, with the order to do things in and what to check.

  DETAILED EXPLANATION:
    Written for a first production launch by one person. It is provider-neutral where possible and gives examples where a concrete choice helps. Do the steps in order. Nothing here requires
    putting a secret in the repository: all secrets live in the hosts' "environment variables" screens. Run `npx tsx scripts/doctor.ts` (in the server folder) before and after each step.
    Check each provider's current pages for prices and regions: they change.
-->

# Deploying E Marks the Spot

## 0. The picture

```text
 members' phones and browsers
          |
   https://app.yourdomain.com   (the website: static files on a static host)
          |   calls
   https://api.yourdomain.com   (the API server: one container)
          |
   Neon Postgres (database)     Cloudinary (photos)     Resend (email)     Expo (push)     Anthropic (AI)
```

Use **subdomains of one domain** (`app.` and `api.`): the website's sign-in cookie then stays a same-site cookie and everything is simpler and safer. Using two unrelated domains (for example `something.vercel.app` and `something.onrender.com`) can break the refresh cookie.

## 1. Before you start
- A domain name you control (a `.co.ke` or `.com` domain from any registrar).
- Accounts: GitHub (the code), Neon (database), a server host, a static host, Cloudinary, Resend (email). An Anthropic key is optional.
- Everything passes locally: `npm run typecheck` in `server` and `web`, `npx tsx tests/run-all.ts`, and `npx tsx scripts/doctor.ts`.
- `package-lock.json` is committed in `server/` and `web/`.

## 2. Production database (Neon)
1. Create a **separate Neon project** for production (never reuse your development database). Choose the region closest to your server host. Neon has no Africa region at the time of writing: Frankfurt is a common choice for Kenya. Check the current list.
2. Copy the connection string (with `sslmode=require`). Use the **direct** (not pooled) string for migrations.
3. Apply the migrations from your own computer, in a terminal window only (the value is not saved anywhere):
   ```powershell
   cd server
   $env:DATABASE_URL = "paste the production connection string"
   npm run migrate
   Remove-Item Env:DATABASE_URL
   ```
4. Look at the Neon page for **backups / point-in-time restore** and check what your plan keeps. Free plans keep little history. Decide how often you will also export a copy yourself (`pg_dump`), and **test a restore once** before launch.

## 3. Secrets for production
Generate NEW values (never reuse development ones):
```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```
The first is `JWT_ACCESS_SECRET`, the second `FIELD_ENCRYPTION_KEY`. **Store both in a password manager** (and the key in a second safe place): if `FIELD_ENCRYPTION_KEY` is lost, encrypted emergency contacts and two-factor secrets cannot be read again. Never email them or put them in the repository.

## 4. The API server
Any host that runs a Docker container works (Render, Railway, Fly.io, a VPS). Fly.io has a Johannesburg region; many others have Frankfurt or Ireland. Keep the server in the **same region as the database** for speed.

Example with a typical "web service from GitHub" host:
1. New web service from your GitHub repository. **Root directory: `server`**. Runtime: **Docker** (it uses `server/Dockerfile`).
2. Health check path: `/health`.
3. Environment variables (names are in `server/.env.example`):

   | Variable | Value |
   | --- | --- |
   | `NODE_ENV` | `production` |
   | `DATABASE_URL` | the production Neon string |
   | `JWT_ACCESS_SECRET`, `FIELD_ENCRYPTION_KEY` | the values from step 3 |
   | `CORS_ORIGINS` | `https://app.yourdomain.com` (exactly, no slash) |
   | `APP_BASE_URL` | `https://app.yourdomain.com` |
   | `TRUST_PROXY` | `1` (the host's proxy sits in front of the server) |
   | `ADMIN_REQUIRE_2FA` | `true` |
   | `EMAIL_PROVIDER` | `resend` (step 7) |
   | Cloudinary and Anthropic keys | see steps 7 and 8 |

4. Add the custom domain `api.yourdomain.com` in the host's screen and create the DNS record it asks for. HTTPS certificates are issued by the host.
5. **Run only ONE instance** at first: the rate limiters and the feed cache live in the server's memory. To run several instances later, move them to a shared store (Redis); see `server/docs/AI_HANDOFF.md`.
6. Create the first admin, from your computer, again with the production string only in that window:
   ```powershell
   cd server
   $env:DATABASE_URL = "production string"
   $env:SEED_ADMIN_EMAIL = "you@yourdomain.com"
   $env:SEED_ADMIN_USERNAME = "yourname"
   $env:SEED_ADMIN_PASSWORD = "a long unique password"
   npm run seed:admin
   Remove-Item Env:DATABASE_URL, Env:SEED_ADMIN_EMAIL, Env:SEED_ADMIN_USERNAME, Env:SEED_ADMIN_PASSWORD
   ```
7. Open `https://api.yourdomain.com/health`: it should say `{"status":"ok","database":true}`.

## 5. The website
Any static host works (Cloudflare Pages, Netlify, Vercel, GitHub Pages with care for routing).
1. New site from the GitHub repository. **Root: `web`**. Build command: `npm run build`. Output folder: `dist`.
2. Build-time variable: `VITE_API_URL` = `https://api.yourdomain.com`.
3. `web/public/_redirects` makes every page address (like `/marks/123`) load the app; Cloudflare Pages and Netlify read it. On a host that needs another mechanism, configure "rewrite all paths to /index.html".
4. Security headers: copy `web/public/_headers.example` to `web/public/_headers`, replace `https://api.example.com` with your API address, commit. It adds a Content-Security-Policy; open the site and the browser console to confirm nothing legitimate is blocked (maps, photos, API calls).
5. Add the custom domain `app.yourdomain.com`.
6. Sign in with the admin you created. The first time, set up two-factor login and **save the backup codes**.

## 6. Photos (Cloudinary)
Create a cloud, copy the cloud name, API key and API secret into the server's environment (`CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`). Uploads are signed by the server and go directly from the member's device to Cloudinary. Set a monthly usage alert in Cloudinary.

## 7. Email (Resend)
Add your domain in Resend and create the DNS records it shows (SPF and DKIM), wait until it says verified, then put the key in the server's environment and set `EMAIL_PROVIDER=resend`. Send yourself a "forgot password" email to test. Until this is done, verification and reset emails are only printed in the server log.

## 8. Optional: AI assistant and push
- `ANTHROPIC_API_KEY` switches the AI features on. In the Anthropic console set a **monthly spend limit**; in the admin panel, Settings, set a sensible daily limit per member.
- Push notifications use Expo's service; they matter once the mobile app exists.

## 9. Monitoring and backups
- **Uptime:** add a free uptime monitor (for example UptimeRobot) on `https://api.yourdomain.com/health` with an email or phone alert.
- **Logs:** the server writes JSON logs; your host shows them. Search for `"level":50` (errors). Request logs contain paths only, never query strings or passwords.
- **Errors:** consider adding an error-tracking service later; none is wired in yet.
- **Backups:** see step 2 (restore test!). Also keep the `FIELD_ENCRYPTION_KEY` backup.
- **Costs:** set budget alerts at the host, Neon, Cloudinary and Anthropic.

## 10. Go-live check (15 minutes)
1. `npx tsx scripts/doctor.ts` against production variables (set them in the terminal window like step 2): no FAIL.
2. Register a normal account on the live site, verify the email, make a mark with a photo, share it, like it from the admin account.
3. Press the help button (do NOT send a real alert unless you want to test with your own contact).
4. Check the admin dashboard and the audit log.
5. Work through `docs/PRODUCTION_CHECKLIST.md`.

## 11. Updating later
Push to `main` (the CI checks must be green), let the host redeploy the server and the website. If a release added a new file in `server/db/migrations`, run `npm run migrate` against production BEFORE or right after deploying (the server and the database must agree). To go back, redeploy the previous version at the host; migrations are not undone automatically, so write each migration to be safe to keep (the project's rule: never edit an applied migration).

## 12. Common problems
| Symptom | Likely cause |
| --- | --- |
| The website loads but every request fails with a CORS error | `CORS_ORIGINS` differs from the website address (a slash, `http` instead of `https`, `www`) |
| Everyone seems to be signed out after a minute | the website and the API are on unrelated domains (cookie blocked): use subdomains of one domain |
| All visitors are rate-limited together | `TRUST_PROXY` is 0 behind a proxy: set it to 1 |
| `/health` says the database is false | wrong `DATABASE_URL`, or the Neon project is suspended or out of limits |
| Emails never arrive | `EMAIL_PROVIDER` is still `console`, or the Resend domain is not verified |
| Photos fail to upload | Cloudinary variables missing, or the CSP file blocks Cloudinary |
| The map is blank | the CSP file blocks the map tiles: adjust `img-src` |

<!--
  File: docs/DEPLOYMENT.md
  End of file
-->