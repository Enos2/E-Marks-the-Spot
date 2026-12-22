/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/modules/onboarding/onboarding.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The "Getting started" checklist for new members, and the "Beta health" numbers for the admin team. Two routers: onboardingRouter (/api/v1/onboarding) and adminBetaRouter (/api/v1/admin/beta,
 *   mounted before /admin).
 *
 * DETAILED EXPLANATION:
 *   MEMBER: GET /api/v1/onboarding (signed in) returns the steps with a done flag each, worked out from what the member really did (nothing is stored):
 *     verify your email; mark your first spot; add an emergency contact (so the I am lost button can reach someone); follow someone; pick what you enjoy (feed interests); add a photo or a few words
 *     to your profile; turn on two-factor sign-in (optional). Each step has a short hint and the page where it is done. Also {doneCount, total}.
 *   TEAM: GET /api/v1/admin/beta/overview (needs stats.read) returns numbers only: active members, new members in 7 days, members who signed in during 7 days, verified emails, marks and hunts made in
 *   7 days, public marks, open support messages (and how many are safety concerns, and the age of the oldest waiting message in hours), invite codes still unused and used, open reports, listings and
 *   pictures waiting for review, open server errors, and the number of new members for each of the last 14 days (Nairobi days). No names, no emails.
 *
 * CONNECTS TO: db tables users, marks, follows, emergency_contacts, user_interests, hunts, support_tickets, invite_codes, reports, businesses, business_media, error_events; web components/GettingStarted.tsx and components/admin/BetaHealth.tsx.
 *
 * AI NOTE: Keep every member query scoped to the caller. The overview must stay free of personal data. A new onboarding step needs: its test in tests/db/onboarding.test.ts and a real page to send the member to.
 */
import { Router } from "express";
import { query } from "../../db/database";
import { asyncHandler, requireAdmin, requireAuth, requirePermission } from "../../middleware/security-middleware";

export const onboardingRouter = Router();
export const adminBetaRouter = Router();

export interface OnboardingStep {
  id: string;
  title: string;
  hint: string;
  href: string;
  done: boolean;
  optional: boolean;
}

export async function onboardingSteps(userId: string): Promise<OnboardingStep[]> {
  const result = await query<{ verified: boolean; profile: boolean; contact: boolean; mark: boolean; follow: boolean; interests: boolean; twofa: boolean }>(
    `SELECT (u.email_verified_at IS NOT NULL) AS verified,
            (u.avatar_url IS NOT NULL OR COALESCE(char_length(u.bio), 0) > 0) AS profile,
            EXISTS (SELECT 1 FROM emergency_contacts c WHERE c.user_id = u.id) AS contact,
            EXISTS (SELECT 1 FROM marks m WHERE m.owner_id = u.id AND m.deleted_at IS NULL) AS mark,
            EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = u.id AND f.status = 'accepted') AS follow,
            EXISTS (SELECT 1 FROM user_interests i WHERE i.user_id = u.id AND (i.picker_done_at IS NOT NULL OR cardinality(i.explicit_categories) > 0)) AS interests,
            u.totp_enabled AS twofa
       FROM users u WHERE u.id = $1`,
    [userId],
  );
  const r = result.rows[0] ?? { verified: false, profile: false, contact: false, mark: false, follow: false, interests: false, twofa: false };
  return [
    { id: "verify", title: "Verify your email", hint: "Open the link we emailed you. It lets us send receipts and password resets.", href: "/settings", done: r.verified, optional: false },
    { id: "mark", title: "Mark your first spot", hint: "Pin a place you have been. It stays private until you choose to share it.", href: "/marks/new", done: r.mark, optional: false },
    { id: "contact", title: "Add an emergency contact", hint: "So the I am lost button can reach someone you trust. Do this before you need it.", href: "/settings", done: r.contact, optional: false },
    { id: "follow", title: "Follow an explorer", hint: "Find people to follow in Explore, People.", href: "/explore?tab=people", done: r.follow, optional: false },
    { id: "interests", title: "Pick what you enjoy", hint: "So your Home feed is useful from day one.", href: "/settings/feed", done: r.interests, optional: false },
    { id: "profile", title: "Add a photo or a few words about you", hint: "Explorers like to know who they follow.", href: "/settings", done: r.profile, optional: false },
    { id: "twofa", title: "Turn on two-factor sign-in", hint: "An extra lock on your account. Recommended, not required.", href: "/settings", done: r.twofa, optional: true },
  ];
}

export async function betaOverview() {
  const [counts, signups] = await Promise.all([
    query<Record<string, number>>(
      `SELECT
         (SELECT count(*)::int FROM users WHERE status = 'active') AS members,
         (SELECT count(*)::int FROM users WHERE created_at > now() - interval '7 days') AS new_7d,
         (SELECT count(*)::int FROM users WHERE last_login_at > now() - interval '7 days') AS active_7d,
         (SELECT count(*)::int FROM users WHERE status = 'active' AND email_verified_at IS NOT NULL) AS verified,
         (SELECT count(*)::int FROM marks WHERE created_at > now() - interval '7 days' AND deleted_at IS NULL) AS marks_7d,
         (SELECT count(*)::int FROM marks WHERE visibility = 'public' AND deleted_at IS NULL) AS public_marks,
         (SELECT count(*)::int FROM hunts WHERE created_at > now() - interval '7 days' AND deleted_at IS NULL) AS hunts_7d,
         (SELECT count(*)::int FROM support_tickets WHERE status <> 'closed') AS support_open,
         (SELECT count(*)::int FROM support_tickets WHERE status <> 'closed' AND category = 'safety') AS support_safety,
         (SELECT COALESCE(extract(epoch FROM now() - min(created_at)) / 3600, 0)::int FROM support_tickets WHERE status = 'open') AS support_oldest_hours,
         (SELECT count(*)::int FROM invite_codes WHERE used_at IS NULL AND revoked_at IS NULL AND expires_at > now()) AS invites_unused,
         (SELECT count(*)::int FROM invite_codes WHERE used_at IS NOT NULL) AS invites_used,
         (SELECT count(*)::int FROM reports WHERE status = 'open') AS reports_open,
         (SELECT count(*)::int FROM businesses WHERE status = 'pending') AS listings_pending,
         (SELECT count(*)::int FROM business_media WHERE status = 'pending') AS pictures_pending,
         (SELECT count(*)::int FROM error_events WHERE status = 'open') AS errors_open`,
  ),
  query<{ day: string; n: number }>(
    `SELECT to_char(d::date, 'YYYY-MM-DD') AS day, count(u.id)::int AS n
       FROM generate_series((now() AT TIME ZONE 'Africa/Nairobi')::date - 13, (now() AT TIME ZONE 'Africa/Nairobi')::date, interval '1 day') d
       LEFT JOIN users u ON (u.created_at AT TIME ZONE 'Africa/Nairobi')::date = d::date
      GROUP BY d ORDER BY d`,
  ),
  ]);
  const c = counts.rows[0]!;
  return {
    members: c["members"],
    newMembers7d: c["new_7d"],
    activeMembers7d: c["active_7d"],
    verifiedEmails: c["verified"],
    marks7d: c["marks_7d"],
    publicMarks: c["public_marks"],
    hunts7d: c["hunts_7d"],
    supportOpen: c["support_open"],
    supportSafetyOpen: c["support_safety"],
    supportOldestHours: c["support_oldest_hours"],
    invitesUnused: c["invites_unused"],
    invitesUsed: c["invites_used"],
    reportsOpen: c["reports_open"],
    listingsPending: c["listings_pending"],
    picturesPending: c["pictures_pending"],
    errorsOpen: c["errors_open"],
    signupsPerDay: signups.rows,
  };
}

onboardingRouter.get(
  "/",
  requireAuth,
  asyncHandler(async (req, res) => {
    const steps = await onboardingSteps(req.auth!.userId);
    res.json({ steps, doneCount: steps.filter((s) => s.done).length, total: steps.length });
  }),
);

adminBetaRouter.use(requireAuth, requireAdmin, requirePermission("stats.read"));

adminBetaRouter.get(
  "/overview",
  asyncHandler(async (_req, res) => {
    res.json(await betaOverview());
  }),
);

// File: server/src/modules/onboarding/onboarding.ts
// End of file