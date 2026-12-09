<!--
  PROJECT: E Marks the Spot
  FILE: docs/PAYMENTS.md
  STATUS: NEW FILE

  PURPOSE:
    How Plus and M-Pesa payments work, how to try them safely on your computer, how to connect real M-Pesa, what protects members' money and data, and what to decide and check before charging real people.

  DETAILED EXPLANATION:
    The code is in server/src/payments/ and server/src/modules/payments/. The Daraja field names and endpoints in the code follow Safaricom's public documentation as the author knows it:
    VERIFY them against the current Daraja documentation and test in the SANDBOX before going live. Nothing here is legal or tax advice.
-->

# Plus and M-Pesa payments

## What members get
**Plus** is a one-off payment (1 month or 12 months, nothing renews by itself). Today it gives insights for 60 and 90 days and a CSV download of them. Safety and privacy features (the help button, hidden locations, blocking, reporting, data download) are **never** behind a payment. The list shown to members is `PERKS` in `server/src/payments/plans.ts`: only list a perk there once it is really enforced.

## The three modes (`PAYMENTS_MODE` in `server/.env`)
| Mode | Meaning |
| --- | --- |
| `off` (default) | Nobody can buy. The Plus page says it is not available yet. |
| `simulated` | Development only. The purchase screen works with **Approve** and **Cancel** buttons, no real money moves. The server refuses this mode when `NODE_ENV=production`. |
| `daraja` | Real M-Pesa through Safaricom's Daraja API. |

Prices (placeholders, decide your own): `PLUS_PRICE_MONTH_KES=199`, `PLUS_PRICE_YEAR_KES=1999`.

## Try it on your computer (simulated), 5 minutes
1. In `server/.env` add `PAYMENTS_MODE=simulated`, restart the server, and run `npm run migrate` (migration `010_payments.sql`).
2. Sign in with an account whose email is verified, open **Plus** in the website (`/plus`), choose a plan, enter any Safaricom-looking number such as `0712345678`, press pay.
3. Press **Approve** (or **Cancel**) in the yellow "simulated" box. Plus becomes active; the receipt appears in the list; the Extended insights section opens.
4. In **Admin, Payments** you can see the payment and gift Plus to a member.

## Connect real M-Pesa (Daraja)
1. Create a developer account at the Safaricom Daraja portal and create an app that has **Lipa na M-Pesa Online (STK Push)**. In the sandbox the portal gives you a test shortcode and a test passkey: copy them from the portal.
2. Put the settings in `server/.env` (never in Git):
   ```text
   PAYMENTS_MODE=daraja
   MPESA_ENV=sandbox
   MPESA_CONSUMER_KEY=...
   MPESA_CONSUMER_SECRET=...
   MPESA_SHORTCODE=...
   MPESA_PASSKEY=...
   MPESA_CALLBACK_BASE_URL=https://your-public-api-address
   MPESA_CALLBACK_SECRET=a-long-random-string-of-24-or-more-characters
   ```
   Generate the secret with `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`. For a till number add `MPESA_TRANSACTION_TYPE=CustomerBuyGoodsOnline`.
3. Safaricom must be able to reach your callback: it must be a **public HTTPS address**. On your own computer use a tunnel (for example Cloudflare Tunnel or ngrok) and put its address in `MPESA_CALLBACK_BASE_URL`. The callback path is `/api/v1/payments/mpesa/callback/<MPESA_CALLBACK_SECRET>`; the server builds it for you.
4. Run `npx tsx scripts/doctor.ts`: the Payments section tells you what is missing. Test with the Daraja sandbox test numbers from the portal.
5. **Going live:** Safaricom has a "go live" process for your paybill or till (business registration and approval). When approved, set `MPESA_ENV=production` with your live shortcode, passkey and keys, and test once with a small real payment from your own phone.

## How the money flow stays safe
1. The member presses pay: we create a **pending** payment (the database allows only one per member, so a double click cannot charge twice) and ask M-Pesa to send the PIN prompt to the phone. The full phone number is used once and **never stored**: only the last 4 digits.
2. The member enters the PIN. M-Pesa posts the result to our callback address.
3. A callback is only a **hint**: before crediting a success, the server asks Safaricom directly (STK Query) and credits only if Safaricom confirms. A forged callback cannot create a Plus membership.
4. Other checks: the amount must equal what we asked for; the M-Pesa receipt number is unique (it can never pay twice); a repeated callback does nothing (idempotent); the callback address contains a secret (it is blanked in the server's own logs, but your host's access logs may show it: treat it as a second lock, not the only one).
5. If the callback never arrives, the member's screen asks Safaricom after 45 seconds (reconcile), and an admin can press **Reconcile** on a stuck payment.
6. Every step writes a row in `payment_events` (never with a phone number) for disputes.

## Problems and what to do
| Symptom | Cause and fix |
| --- | --- |
| The Plus page says payments are not available | `PAYMENTS_MODE` is off, or the settings are incomplete: run `npx tsx scripts/doctor.ts` |
| "M-Pesa did not send the payment prompt" | wrong credentials, shortcode or passkey, a non-Safaricom number, or the sandbox is down. Check the server log (it never prints phone numbers or secrets) |
| The member paid but Plus is not active | the callback did not arrive or could not be confirmed: open Admin, Payments, press **Reconcile** on the payment; if Safaricom no longer knows the transaction, check the M-Pesa statement and use **Gift Plus** with a reason |
| A payment stays "waiting" | the customer has not answered the prompt; it expires after 5 minutes and they can try again |

## Before charging real people (decisions and checks)
- **Prices and plans:** decide them. Remember Kenya's tax rules for digital services (VAT and income tax): check with an accountant.
- **Refund and cancellation policy** and your **Terms of Use** must say what Plus is, that it is one-off, and how to get help. Publish them before launch.
- **Receipts:** the member gets an in-app notice and an email receipt after each payment.
- **Data protection:** payments store the amount, plan, M-Pesa receipt and last 4 phone digits. Mention this in the Privacy Policy. Check your obligations under Kenya's Data Protection Act, 2019.
- **Reconcile your books** against the M-Pesa statement regularly; the Admin, Payments list shows receipts.
- **Test in the sandbox first**, then with one small real payment.

## Adding more Plus perks later
Add the feature behind `requirePlus` (see `server/src/modules/plus/plus.ts`) or read `getEntitlements(userId)`, then add one line to `PERKS`. `collectionsMax` and `collectionMarksMax` exist in `server/src/lib/entitlements.ts` but are NOT enforced yet by the collections module: apply them there before advertising them.

<!--
  File: docs/PAYMENTS.md
  End of file
-->