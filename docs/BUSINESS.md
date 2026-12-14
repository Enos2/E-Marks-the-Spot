<!--
  PROJECT: E Marks the Spot
  FILE: docs/BUSINESS.md
  STATUS: NEW FILE

  PURPOSE:
    How Places (local business listings) and sponsored hunts work, the rules that keep them fair and private, how a moderator handles a listing, and what to decide before inviting businesses.

  DETAILED EXPLANATION:
    The code is in server/src/modules/business/business.ts, server/src/modules/admin/admin-business.ts and server/src/lib/business-rules.ts. Read server/docs/FEATURE_NOTES.md first.
    Nothing here is legal or tax advice.
-->

# Places and sponsored hunts

## The idea
Explorers want to know where to eat, stay and find a guide. Local businesses want to be found. **Places** is a plain directory for that, kept apart from the feed on purpose: the ranking engine stays purely about what people respond to, and nobody can pay to be pushed into someone's feed.

## What businesses get
- A free **listing** (name, category, description, address, a public map point, phone, website, opening hours).
- After a moderator approves it and sets a **listing period**, it shows in **Places** (`/places`), searchable by name, category and distance, with its own page (`/places/<name>`).
- Optionally a **Featured** label (always visible) that puts it first in the directory.
- A **Sponsored by** label on an **open** treasure hunt that the business owner created.

## Rules (also in the code and the tests)
1. **No hidden advertising.** Order in the directory is Featured (labelled) first, then nearest (if a location was shared) or A to Z. Businesses never appear inside feeds or search results of marks.
2. **No tracking.** Nothing records who looked at a listing. No data about members is shared with businesses. Owners see only their own listing, its status and the moderator's note.
3. **Review before it shows.** A listing starts "pending". Changing the name, category, description, website, phone or location of an approved listing sends it back to review, so an approved business cannot be swapped for a different one. Address text and opening hours can be changed freely.
4. **The public never sees the owner.** Public answers contain no username or email. The map point is public because the owner entered it for that purpose.
5. **Websites must be https**, phone numbers are checked, texts are cleaned, at most 3 listings per member, a verified email is needed.
6. **Reports and suspension.** Any member can report a live listing. A moderator can suspend it (reports are closed as resolved, the owner is told why) or dismiss the reports. A suspended listing cannot be edited by its owner.
7. **Sponsored hunts** need: a live listing, an OPEN hunt created by the SAME member, and a moderator's approval. The label shows only while the hunt is active, open and visible and the business is still listed. One sponsor per hunt.

## How a moderator works (Admin, Businesses)
1. Open **Admin, Businesses**: new listings are waiting (oldest first, listings with open reports first).
2. Check the details (does it look like a real local business? is the website real? does the map point match the address?).
3. **Approve** with the listing period in months. If the business paid you outside the app (for example M-Pesa to your till), write the receipt in "payment reference". A free introductory period is simply an approval without a payment reference. **Reject** or **Suspend** need a reason: the owner sees it.
4. Later: **Extend** for a renewal, **Feature** to put a listing first, **Reinstate** a suspended listing, **Dismiss reports**.
5. Approve or reject **sponsor labels** in the second part of the screen.
Everything is written to the audit log.

## Decisions for you before inviting businesses
- **Pricing and terms.** Prices are not in the code: you agree them with each business and record the period. Publish simple Terms for businesses (what is allowed, what happens on suspension, refunds).
- **Online payment for listings** is not built yet. It can reuse the Plus payment code (M-Pesa STK Push) in a later round.
- **Verification.** Today a moderator judges by looking. For higher trust, ask for a business registration number or a photo of the shopfront by email, and record that you checked in "payment reference" or the audit reason.
- **Tax and licences.** Check with an accountant and a lawyer: business income, VAT on advertising, and any rules for advertising in Kenya.
- **Disclosure.** Sponsored and Featured are labelled in the app. Keep it that way.

## Known gaps
- The hunt detail page does not yet show the "Sponsored by" label itself (the data is ready at `GET /api/v1/business/hunt/:huntId`); sponsored hunts are shown on the Places page.
- No photos or logos for businesses yet (needs a new upload purpose in the media module).
- No business statistics (deliberately: no tracking of viewers).
- The report queue of the general Reports screen lists business reports but cannot act on them: use Admin, Businesses.
- Not in the mobile app yet.

<!--
  File: docs/BUSINESS.md
  End of file
-->