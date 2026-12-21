<!--
  PROJECT: E Marks the Spot
  FILE: docs/BETA.md
  STATUS: NEW FILE

  PURPOSE:
    How to run the closed beta: invite codes, what testers should do, how to talk to them, and what to watch. A companion to docs/LAUNCH_READINESS.md.

  DETAILED EXPLANATION:
    Do this only after Gates A to F of LAUNCH_READINESS.md are green (tests pass, the doctor shows no FAIL, deployed, email and photos working).
-->

# Running the closed beta

## 1. Make sign-up invite-only
In the server's environment (server/.env, or your host's settings) add `BETA_INVITE_REQUIRED=true` and restart. Sign-up now asks for an invite code; without one, registration is refused. To open sign-up again, remove the line (or set it to anything other than `true`).

## 2. Make invite codes
Admin, Community, Invites: choose how many (1 to 50), a note (for example "Wanjiru, hiking club") and how many days they stay valid (default 14). The codes appear once in the list and always in the table below. Send each code to ONE person. A code works once, is checked in a few seconds, and an unused code can be revoked.

## 3. Brief your testers (send this with the code)
- What the app is, and that it is a beta: things will break, please tell us.
- Try the basics: sign up, verify the email, mark a spot with a photo, make one mark public and one private, hide a location, follow a friend.
- If they are willing, try a treasure hunt together outdoors, and the I am lost button with ONE of their own contacts (never a real emergency).
- Use Support (the footer and the user menu) for anything wrong, and the Report button for content.
- Remind them: in a real emergency call 999 or 112.

## 4. What YOU watch every day
- Admin, Operations: email queue and server errors (and the alerts that reach you by themselves).
- Admin, Community, Support: answer every message within a day. Safety messages first.
- Admin, Reports, Moderation, Businesses and Safety alerts.
- The uptime monitor on /health.

## 5. Consent and data
- Every new member's acceptance of the Terms is recorded (version and date). When you materially change the Terms or Privacy Policy, bump TERMS_VERSION in server/src/modules/legal/legal.ts: every member then sees a "We updated our Terms" window and must accept.
- Members can download what the newer features store about them at Settings, My data, and the rest at Settings, Download my data.
- Payment records are kept when an account is deleted (accounting), without the member attached.

## 6. Ending the beta
Review the support messages and the errors, fix the top problems, finish Gates H to N of LAUNCH_READINESS.md, then remove `BETA_INVITE_REQUIRED` to open sign-up.

<!--
  File: docs/BETA.md
  End of file
-->