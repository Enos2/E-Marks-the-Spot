<!--
  PROJECT: E Marks the Spot
  FILE: docs/LAUNCH_READINESS.md
  STATUS: NEW FILE

  PURPOSE:
    The honest answer to "is it production ready?": every gate between today and a public launch, what "done" means for each, and who does it. Update the status column as gates turn green.

  DETAILED EXPLANATION:
    "Production ready" is not a feeling: it is a list of checks that have actually been run. Status words: DONE (proved), NEEDS YOU (only you can do it), NEEDS ME (a code task for the assistant), NEEDS A PROFESSIONAL
    (lawyer, accountant, security reviewer). A gate is green only when the evidence in the last column exists. Date of this assessment: 17 December 2026.
-->

# Launch readiness

## Where it stands today
The code is feature-rich and the server starts against a real database. But most of it has **never been run by tests, by a real payment, on a real phone, or in production.** That is normal at this stage and it is exactly what the gates below are for.

## Stage 1: CLOSED BETA (about 20 trusted people) needs Gates A to D
| Gate | What "done" means | Who | Status | Evidence needed |
| --- | --- | --- | --- | --- |
| A. Automated tests | `npx tsx tests/run-all.ts` passes (unit), and with `$env:TEST_DB="yes"` on a Neon BRANCH the database tests pass too | NEEDS YOU, then ME to fix failures | NOT STARTED | the test output pasted |
| B. Type checks | `npm run typecheck` is clean in `server` and `web` | NEEDS YOU | SERVER DONE, WEB FIXED (re-run) | both outputs |
| C. Health check | `npx tsx scripts/doctor.ts` shows no FAIL against the PRODUCTION settings | NEEDS YOU | NOT STARTED | doctor output |
| D. Deployment | server and website live on HTTPS, production database, migrations applied, super admin with 2FA, backups made and a restore tested, uptime monitor on /health | NEEDS YOU (guide: docs/DEPLOYMENT.md) | NOT STARTED | live /health, a restore test |
| E. Email | a real provider (Resend) verified; sign-up, password reset and a receipt arrive | NEEDS YOU | NOT STARTED | the three emails received |
| F. Photos | Cloudinary configured; a mark with photos and a business logo upload and show | NEEDS YOU | NOT STARTED | screenshots |
| G. Maps | map tiles load (referrer policy fixed); check the tile provider's usage rules for your expected traffic | DONE (fix) / NEEDS YOU | FIXED | map screenshot |

## Stage 2: OPEN BETA (anyone can join, still labelled beta) also needs
| Gate | What "done" means | Who | Status |
| --- | --- | --- | --- |
| H. Payments (if charging) | Daraja SANDBOX test passes; then ONE small real payment from your own phone credits Plus and the receipt email arrives; reconcile tested | NEEDS YOU (docs/PAYMENTS.md) | NOT STARTED |
| I. Real-device test | on real phones, outdoors: Mark a spot with GPS, a hunt with real checkpoints, the help button (alerting your OWN contact), photos, hidden location really hidden | NEEDS YOU | NOT STARTED |
| J. Privacy proof | the privacy tests pass (Gate A) AND you manually try: another account cannot see a private mark, a hidden-location mark is approximate, a blocked person cannot see you | NEEDS YOU | NOT STARTED |
| K. Legal | a Kenyan lawyer reviews the Privacy Policy, Terms and the Safety page; placeholders filled in; `LEGAL.draft = false`; check Data Protection Act registration with the ODPC; an accountant confirms tax on Plus and listings | NEEDS A PROFESSIONAL | DRAFTS WRITTEN |
| L. Security review | an independent review (or at least a careful pass by someone experienced) of sign-in, tokens, admin, the help system and payments; fix what they find | NEEDS A PROFESSIONAL | NOT STARTED |
| M. Moderation readiness | at least two people know the admin panel; a plan for reports, help alerts and business listings every day | NEEDS YOU | NOT STARTED |
| N. Support | a monitored support email address and a reply routine | NEEDS YOU | NOT STARTED |

## Stage 3: PUBLIC LAUNCH also needs
| Gate | What "done" means | Who |
| --- | --- | --- |
| O. Soak | 2 to 4 weeks of beta with no serious bug, no data problem, alerts working (Admin, Operations) | time |
| P. Load check | a simple load test; the one-server limit understood (rate limits and the feed cache are per server) | NEEDS ME + YOU |
| Q. Mobile app (if launching an app) | the mobile screens are built and tested, store listings, privacy forms | NEEDS ME + YOU (not started) |
| R. Backups and recovery | a restore drill repeated, a written plan for "what if the database or the host fails" | NEEDS YOU |

## How to use this file
1. Do Gate A first: it is the cheapest way to learn what is really broken.
2. Paste the output of each gate here in chat, or tick it off in this file with the date.
3. Do not skip K (legal) and L (security) for anything that holds other people's locations and emergency contacts.
4. Launch in stages. A small closed beta teaches more than any amount of reading code.

<!--
  File: docs/LAUNCH_READINESS.md
  End of file
-->