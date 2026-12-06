<!--
  PROJECT: E Marks the Spot
  FILE: docs/PRODUCTION_CHECKLIST.md
  STATUS: NEW FILE

  PURPOSE:
    The list to tick before opening E Marks the Spot to the public, and to repeat for every big release: security, privacy and legal, data, operations and product.

  DETAILED EXPLANATION:
    Print it or copy it into an issue. An unchecked item is not always a blocker, but you should know why you are skipping it. Items marked (legal) need advice from a qualified person in
    your country: this file is a reminder, not legal advice.
-->

# Production checklist

## Security
- [ ] `npx tsx scripts/doctor.ts` shows no FAIL against the production variables
- [ ] Production secrets are NEW (not the development ones) and stored in a password manager; `FIELD_ENCRYPTION_KEY` has a second safe backup
- [ ] `.env` files are not in Git (`git status`, and search the history for keys if unsure)
- [ ] HTTPS everywhere; `CORS_ORIGINS` is exactly the website address
- [ ] `ADMIN_REQUIRE_2FA=true`; every admin has two-factor login and saved backup codes
- [ ] The first super admin password is long and unique; `SEED_ADMIN_PASSWORD` is not left in any environment
- [ ] Security headers file (`_headers`) is active and the site still works
- [ ] Only ONE server instance until rate limits and caches move to a shared store
- [ ] Cloudinary, Anthropic and Resend keys are restricted and have spend or usage alerts
- [ ] GitHub: branch protection on `main`, CI green, two-factor login on the GitHub account

## Privacy and legal (legal)
- [ ] Privacy Policy published and linked from sign-up and the app (what is collected: account, marks, photos, location, contacts; why; who sees it; how long; how to delete)
- [ ] Terms of Use published (community rules, what happens to bad content, age limits)
- [ ] Kenya's Data Protection Act, 2019: check whether you must register with the Office of the Data Protection Commissioner, and what notices and rights processes you need
- [ ] The "I am lost" feature has a clear disclaimer: it is a helper, not an emergency service; call 999 / 112 in an emergency
- [ ] Location consent wording: marks are private by default, location is read only when pressed, hidden locations are explained
- [ ] A way to contact you for privacy requests and abuse reports (an email address shown in the app)
- [ ] Account deletion and data download work end to end (try both with a test account)
- [ ] App store requirements noted for later: privacy policy URL, in-app account deletion, data safety forms

## Data
- [ ] Migrations applied to production (`npm run migrate`); doctor shows none pending
- [ ] Backups: you know what your database plan keeps; you made one manual export; you RESTORED it once into a scratch database
- [ ] Test data and test accounts removed from production (usernames starting with `zt_` must never exist there)

## Operations
- [ ] Uptime monitor on `/health` with a phone or email alert
- [ ] You know where to read the server logs and how to search for errors
- [ ] Budget alerts at every paid service
- [ ] A written rollback plan (redeploy the previous version; migrations are forward-only)
- [ ] An on-call plan for yourself: who looks at reports, help alerts and the admin dashboard, and how often

## Product
- [ ] Register, verify email, sign in, reset password: all work on the live site with real email
- [ ] Create a mark with a photo, make it public, view it from another account; make a hidden-location mark and confirm others see only an approximate area
- [ ] Hunt: create, add a checkpoint, start, join, find (outdoors with a phone)
- [ ] Help button: contacts are alerted (test with your own contact), helpers see only approximate positions
- [ ] Admin: report a mark from one account, handle it from the admin account, see the audit log entry
- [ ] Appearance themes and the phone layout look right on a real phone

## After launch (first week)
- [ ] Check the admin dashboard and open reports daily
- [ ] Watch errors in the logs and the uptime monitor
- [ ] Look at Insights and the feed: are new members seeing content? (see `server/docs/RANKING.md`, "Measuring and tuning")
- [ ] Collect feedback and fix the top three annoyances before adding features

<!--
  File: docs/PRODUCTION_CHECKLIST.md
  End of file
-->