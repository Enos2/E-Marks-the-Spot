/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/lib/legal-content.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The text of the Privacy Policy, the Terms of Use and the Safety page of E Marks the Spot, as plain data. One place to read, correct and translate it.
 *
 * DETAILED EXPLANATION:
 *   THIS IS A DRAFT, NOT LEGAL ADVICE. It describes what the app really does today (so it is honest and specific), but it MUST be reviewed by a qualified lawyer in Kenya before launch, and the
 *   placeholders in square brackets must be filled in. Steps: (1) fill LEGAL.operator, LEGAL.contactEmail and the other LEGAL values below; (2) decide the items marked DECIDE; (3) have a lawyer review;
 *   (4) set LEGAL.draft to false, which removes the "draft" banner from the pages.
 *   STRUCTURE: each document has a title, a short summary, the date it was last updated and sections. A section has a heading and paragraphs and/or bullet points.
 *   The pages (pages/legal.page.tsx) render this data at /privacy, /terms, /safety and /legal (the index). To change a promise here, the code must really behave that way: keep this text in step with
 *   server/docs/FEATURE_NOTES.md.
 *
 * AI NOTE: Never promise something the code does not do, and when the code changes a data practice (what is stored, for how long, who it is shared with) update this text in the same change.
 */

export interface LegalSettings {
  /** True until a lawyer has reviewed these texts and every placeholder is filled in. */
  draft: boolean;
  operator: string;
  contactEmail: string;
  address: string;
  website: string;
  /** DECIDE: the minimum age. 13 is a common choice; under 18 normally needs a parent or guardian's permission. */
  minimumAge: number;
  updated: string;
}

export const LEGAL: LegalSettings = {
  draft: true,
  operator: "[YOUR NAME OR COMPANY NAME]",
  contactEmail: "[support@your-domain.example]",
  address: "[Your postal address, Nairobi, Kenya]",
  website: "[https://your-domain.example]",
  minimumAge: 13,
  updated: "17 December 2026",
};

export interface LegalSection {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
}

export interface LegalDoc {
  slug: "privacy" | "terms" | "safety";
  title: string;
  summary: string;
  updated: string;
  sections: LegalSection[];
}

const privacy: LegalDoc = {
  slug: "privacy",
  title: "Privacy Policy",
  summary: "What E Marks the Spot collects, why, who can see it, how long we keep it, and the choices you have. Short version: your marks are private until you share them, your location is read only when you press a button, and we do not sell your data.",
  updated: LEGAL.updated,
  sections: [
    {
      heading: "1. Who we are",
      paragraphs: [
        `E Marks the Spot (the app and the website) is run by ${LEGAL.operator} ("we", "us"), ${LEGAL.address}. We decide how your personal data is used, so we are the "data controller". You can reach us at ${LEGAL.contactEmail}.`,
        "We aim to follow Kenya's Data Protection Act, 2019. This policy explains our practices in plain words.",
      ],
    },
    {
      heading: "2. What we collect",
      bullets: [
        "Your account: email address, username, display name and a password. We never store your password itself, only a one-way scrambled form (Argon2id). If you turn on two-factor sign-in, we store the secret that makes it work, encrypted.",
        "What you create: marks (title, description, date, category, tags, photos, footstep trails and the place), collections, comments, hunts and the messages in hunt chats.",
        "Location: a mark has the coordinates you give it. Your phone's location is read only when YOU press a button (for example Mark a spot, Use my location, or the I am lost button), and the apps do not track you in the background.",
        "Your choices and activity: who you follow, likes, comments, reshares, saves into collections, the things you told the feed to show less of, and the interests you picked or that the feed learned from your own activity (see section 6).",
        "Emergency contacts you add: name, phone number and email address. The phone numbers and email addresses are stored encrypted.",
        "Payments (if you buy Plus): the plan, the amount, the status, the M-Pesa receipt number and the LAST 4 DIGITS of the phone number. We do not store the full phone number you pay with.",
        "Technical data: your device's push notification token (if you allow notifications), basic request logs (the time, the page address WITHOUT anything after a question mark, the result and how long it took) and error reports with personal details removed.",
        "Messages you send to us (for example when you contact support) and your reports about other people's content.",
      ],
    },
    {
      heading: "3. Why we use it",
      bullets: [
        "To run the service: your account, your marks, sharing, following, notifications, hunts and the map.",
        "To keep people safe: the I am lost alerts, reports, moderation and preventing abuse.",
        "To suggest things you may enjoy: your Home feed, trending places and search (see section 6).",
        "To process payments and send receipts.",
        "To send you emails you need (verifying your email, resetting your password, receipts) and, only if you switch it on, the weekly summary.",
        "To keep the service working: security, fixing errors and measuring how it is used in totals.",
      ],
      paragraphs: ["We use your data only for these purposes. We do not sell your personal data and we do not use it for advertising."],
    },
    {
      heading: "4. Who can see what",
      bullets: [
        "Marks are PRIVATE by default. You choose, mark by mark, whether a mark is private, visible to friends (people who follow each other) or public.",
        "Hide exact location: for any mark you can hide its exact location. Other people then see only an approximate area (shifted by a few hundred metres), and the mark is not shown on other people's maps or in nearby results. The name of the place is not searchable by others.",
        "Blocking someone hides you from each other.",
        "The I am lost button: your emergency contacts and, if they turned on helper mode, volunteers nearby are alerted. Helpers see only an APPROXIMATE position until you accept their help. Moderators can see more only to review an alert, they must confirm before seeing an exact location, and each time is recorded.",
        "Treasure hunts: the places of checkpoints are never sent to the players' devices. Finds are checked on our server.",
        "Places (business listings): business owners choose to make their name, description, address, phone, website and map point public. Businesses never receive information about you.",
        "Our team: a small number of administrators and moderators can see the data needed to run and protect the service. Their actions are written to an audit log.",
      ],
    },
    {
      heading: "5. Photos, maps and other services we use",
      paragraphs: ["To provide the service we use trusted companies that process data for us. They may only use it to provide their service to us:"],
      bullets: [
        "Neon (database hosting): stores the data described above.",
        "Cloudinary (photo storage and delivery): your photos go directly from your device to Cloudinary.",
        "Resend (email delivery): receives your email address and the email to be sent.",
        "Expo (push notifications): receives your push token and the notification text.",
        "Safaricom M-Pesa (payments): handles your payment. We only see the result.",
        "Anthropic (the AI assistant, only if it is switched on): what you type into the assistant is sent to Anthropic to produce an answer. Do not type sensitive personal information into it.",
        "OpenStreetMap (map pictures): when a map is shown, your browser or phone asks OpenStreetMap's servers for map tiles. They can see your internet address, which map area you are looking at, and the address of our website. We do not send them your name or account.",
        "Our hosting and security providers, who run the servers and the website.",
      ],
    },
    {
      heading: "6. How the feed uses your activity",
      paragraphs: [
        "Your Home feed is chosen by a ranking system. It looks at the marks of people you follow, what is new and popular, how people respond to a mark when it is shown, what is near you (only when you choose to share your location, rounded to about 1 km, used for that request and not stored) and what you seem to like.",
        "What you seem to like is learned from YOUR OWN likes, comments, reshares, saves and marks, and from the interests you pick. You can see it, change your picks, say \"show less\" about things, and erase what the feed learned at any time in Settings, My feed.",
        "To learn which marks people respond to, we count how often each mark was shown and opened, in anonymous counters per mark per hour and per day. These counters do not say who saw what. Nobody can pay to be shown in a feed.",
      ],
    },
    {
      heading: "7. How long we keep data",
      bullets: [
        "Your account, marks and other content: until you delete them or your account.",
        "When you delete a mark or hunt it goes to the trash and is removed for good after 30 days. When you delete your account it is removed after 30 days (during that time it is hidden).",
        "Anonymous feed counters: hourly counters about 2 weeks; daily totals up to 400 days.",
        "Emails: the text of an email is deleted as soon as it is sent. A short record (recipient, subject, time) is kept for 7 days (30 days if it could not be delivered).",
        "Background job history: 60 days. Error reports: resolved ones about 30 days, others up to 90 days.",
        "Payment records (amount, plan, receipt number, last 4 digits): kept as long as the law requires us to keep accounting records. [DECIDE: confirm the period with your accountant.]",
        "Backups of our database may keep deleted data for a short time until they are replaced.",
      ],
    },
    {
      heading: "8. Your choices and rights",
      bullets: [
        "See and download your data: Settings, Download my data.",
        "Correct your information: edit your profile and your marks at any time.",
        "Delete your account and data: Settings, Delete my account.",
        "Control sharing: choose who sees each mark, hide exact locations, block people, and decide which notifications you get.",
        "Emails: the weekly summary is off unless you turn it on, and every such email has an unsubscribe link.",
        "Turn off location: you can refuse location permission in your browser or phone and still use the app (but the map, nearby and I am lost need it).",
        `You may ask us to restrict or stop using your data in certain ways, or to explain how it is used, by writing to ${LEGAL.contactEmail}.`,
        "If you are unhappy with how we handle your data, you can complain to the Office of the Data Protection Commissioner of Kenya (www.odpc.go.ke). We would like the chance to fix it first.",
      ],
    },
    {
      heading: "9. Cookies and similar storage",
      paragraphs: [
        "We use a secure sign-in cookie (to keep you signed in safely) and small items in your browser's storage (for example your chosen theme). We do not use advertising or tracking cookies.",
      ],
    },
    {
      heading: "10. Security",
      paragraphs: [
        "We protect your data with encryption in transit, strong password hashing, encrypted storage of the most sensitive items, rate limits, two-factor sign-in for administrators, access checks on every request and an audit log of administrator actions. No system is perfectly secure. If a problem affects your personal data we will act quickly and tell you and the authorities as the law requires.",
      ],
    },
    {
      heading: "11. Children",
      paragraphs: [
        `E Marks the Spot is for people aged ${LEGAL.minimumAge} and over. If you are under 18, please use it with the permission of a parent or guardian. If you believe a child under ${LEGAL.minimumAge} has an account, tell us and we will remove it. [DECIDE: confirm the minimum age with your lawyer.]`,
      ],
    },
    {
      heading: "12. Changes and contact",
      paragraphs: [
        "If we change this policy in an important way we will tell you in the app or by email before the change takes effect.",
        `Questions or requests about your data: ${LEGAL.contactEmail}.`,
      ],
    },
  ],
};

const terms: LegalDoc = {
  slug: "terms",
  title: "Terms of Use",
  summary: "The rules for using E Marks the Spot: be kind, keep it legal, stay safe, and know what the app is and is not.",
  updated: LEGAL.updated,
  sections: [
    {
      heading: "1. The agreement",
      paragraphs: [
        `By creating an account or using E Marks the Spot you agree to these Terms and to our Privacy Policy. The service is provided by ${LEGAL.operator}. If you do not agree, please do not use it.`,
      ],
    },
    {
      heading: "2. Your account",
      bullets: [
        `You must be at least ${LEGAL.minimumAge} years old. If you are under 18, use the app with a parent or guardian's permission.`,
        "Give true information, keep your password secret and tell us if you think someone else is using your account. You are responsible for what happens through your account.",
        "One person, one account. Do not pretend to be someone else.",
      ],
    },
    {
      heading: "3. Your content",
      paragraphs: [
        "You own what you create (your marks, photos, comments and so on). By posting content you let us store it, show it to the people you chose to share it with, and make copies needed to run the service (for example smaller versions of photos). If you make a mark public, anyone can see it.",
        "You promise that you have the right to post it and that it does not break the law or anyone's rights. Only post photos of people with their permission, and never post private information about others.",
      ],
    },
    {
      heading: "4. Respect others",
      paragraphs: ["Do not use E Marks the Spot to:"],
      bullets: [
        "harass, threaten, bully or discriminate against anyone;",
        "post hate, violence, sexual content involving minors, or anything illegal;",
        "share someone's private location, home or personal details without their permission;",
        "spam, scam, sell illegal goods, or trick people;",
        "use fake accounts, automated tools or tricks to cheat hunts, leaderboards or the feed;",
        "try to break, overload or look for weaknesses in the service, or access other people's data.",
      ],
    },
    {
      heading: "5. Staying safe: the I am lost button is not an emergency service",
      paragraphs: [
        "The I am lost button alerts your emergency contacts and volunteers who chose to help. It is a helper, NOT an emergency service. Helpers are volunteers and may not see or answer your alert. In an emergency call 999 or 112 first. Your phone may have no signal where you are.",
        "Take care when you explore: keep to safe places, tell someone where you are going, mind the weather and daylight, and never put yourself or others in danger to find a mark or a hunt checkpoint.",
      ],
    },
    {
      heading: "6. Treasure hunts",
      bullets: [
        "Hunt organisers must choose safe, legal, publicly accessible places and must not send people onto private land, into danger or to places that need special permission.",
        "Players take part at their own risk, follow the law and the rules of the places they visit, and respect other people and property.",
        "Prizes and rewards are the organiser's responsibility, unless we say otherwise.",
      ],
    },
    {
      heading: "7. Plus and payments",
      bullets: [
        "E Marks the Spot Plus gives extra features, listed on the Plus page. It is a ONE-OFF payment for 1 or 12 months through M-Pesa. Nothing renews automatically.",
        "Prices are shown in Kenyan shillings before you pay. When you pay again before your time ends, the new time is added to what you have left.",
        "Safety and privacy features (the help button, hidden locations, blocking, reporting and downloading your data) are always free.",
        "Refunds: [DECIDE: write your refund rule here, for example: if a payment succeeded but Plus was not activated, we fix it or refund you; otherwise payments are not refundable.] To ask for help with a payment write to " + LEGAL.contactEmail + " with your M-Pesa receipt number.",
      ],
    },
    {
      heading: "8. Places, Featured and Sponsored",
      bullets: [
        "Places is a directory of local businesses. A listing is checked by our team before it appears and is shown only for the listing period agreed with the business. Listings marked Featured, and hunts marked Sponsored, are always labelled as such.",
        "Businesses are never mixed into your feed and cannot buy a place in the ranking.",
        "We do not check or guarantee the quality, safety or prices of any business. Deal with them directly and use your own judgement. Report listings that look wrong.",
        "Business owners must give true information and may list only their own business. We may reject, suspend or remove a listing.",
      ],
    },
    {
      heading: "9. Reports, moderation and suspension",
      paragraphs: [
        "Anyone can report content or people. Our team may hide or remove content, limit features, or suspend or close accounts that break these Terms or put people at risk. We will usually tell you why. You can ask us to review a decision by writing to " + LEGAL.contactEmail + ".",
        "You can stop using E Marks the Spot at any time and delete your account in Settings.",
      ],
    },
    {
      heading: "10. The service and changes",
      paragraphs: [
        "We work hard to keep E Marks the Spot running and accurate, but it is provided \"as it is\". Maps, directions, distances and location accuracy can be wrong, and the service may sometimes be unavailable. We may change or stop features. If we change these Terms in an important way we will tell you before they apply.",
      ],
    },
    {
      heading: "11. Responsibility",
      paragraphs: [
        "To the extent the law allows, we are not responsible for injury, loss or damage that results from your use of the app, from what other people post or do, from places you visit or hunts you join, or from services that are not ours. Nothing in these Terms limits rights that the law says cannot be limited. [LAWYER: review and complete this section.]",
      ],
    },
    {
      heading: "12. Law and contact",
      paragraphs: [
        "These Terms are governed by the laws of Kenya, and the courts of Kenya can decide disputes, unless the law of your country gives you other rights. [LAWYER: confirm.]",
        `Questions about these Terms: ${LEGAL.contactEmail}.`,
      ],
    },
  ],
};

const safety: LegalDoc = {
  slug: "safety",
  title: "Safety",
  summary: "How to explore safely, what the I am lost button can and cannot do, and who to call first.",
  updated: LEGAL.updated,
  sections: [
    {
      heading: "In an emergency, call first",
      bullets: [
        "999 or 112: police and emergency services",
        "1199: Kenya Red Cross",
        "116: child helpline",
        "1195: gender violence helpline",
      ],
      paragraphs: ["The I am lost button is a helper, not an emergency service. It alerts your emergency contacts and volunteers nearby, but they may not see or answer it, and your phone may have no signal."],
    },
    {
      heading: "What the I am lost button does",
      bullets: [
        "It sends an alert to the emergency contacts you added, and to volunteers nearby who turned on helper mode.",
        "Helpers see only an approximate position until you accept their help.",
        "You can cancel the alert at any time. Alerts close by themselves after a while.",
        "Add emergency contacts BEFORE you need them: Settings, Safety.",
      ],
    },
    {
      heading: "Before you go",
      bullets: [
        "Tell someone where you are going and when you expect to be back.",
        "Charge your phone, carry water, and check the weather and the time of sunset.",
        "Download or remember directions: there may be no signal.",
        "Go with friends when you can, especially to remote places.",
      ],
    },
    {
      heading: "While you explore",
      bullets: [
        "Stay on safe, public, legal paths. Do not enter private land, restricted areas or dangerous places to reach a mark or a hunt checkpoint.",
        "Respect wildlife, communities and the places you visit.",
        "Turn back if you feel unsafe. No mark or prize is worth a risk.",
        "Use the hide exact location option for places where you do not want others to know where you were, for example your home.",
      ],
    },
    {
      heading: "Meeting people from the app",
      bullets: [
        "Meet in public, busy places and tell a friend where you are going.",
        "Do not share your home address or private details.",
        "Report and block anyone who makes you uncomfortable. Reports are reviewed by our team.",
      ],
    },
    {
      heading: "Report a problem",
      paragraphs: [`Use the Report button on marks, comments, collections, people and places. For anything urgent about the app, write to ${LEGAL.contactEmail}.`],
    },
  ],
};

export const LEGAL_DOCS: Record<LegalDoc["slug"], LegalDoc> = { privacy, terms, safety };
export const LEGAL_ORDER: Array<LegalDoc["slug"]> = ["privacy", "terms", "safety"];

// File: web/src/lib/legal-content.ts
// End of file