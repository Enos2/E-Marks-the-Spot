/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/SponsorBanner.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The "Sponsored by <business>" label on a treasure hunt page. It is always visible and always says "Sponsored", so a sponsorship is never hidden.
 *
 * DETAILED EXPLANATION:
 *   Asks the server (public call) whether this hunt has an APPROVED sponsor whose listing is currently public. If yes, it shows a small card: the "Sponsored" label, a link to the business page and
 *   the short message the business wrote. If there is no sponsor, or the call fails, it shows nothing and never breaks the page.
 *
 * CONNECTS TO: lib/business-api.ts (businessApi.sponsorOfHunt), lib/hooks.ts, pages/hunt-detail.page.tsx.
 */
import { Link } from "react-router-dom";
import { businessApi } from "../lib/business-api";
import { useAsync } from "../lib/hooks";

export default function SponsorBanner({ huntId }: { huntId: string }) {
  const result = useAsync(() => businessApi.sponsorOfHunt(huntId), [huntId]);
  const sponsor = result.data?.sponsor;
  if (!sponsor) return null;
  return (
    <div className="card row" role="note">
      <span aria-hidden="true">🏆</span>
      <span className="badge badge-neutral">Sponsored</span>
      <span>
        by <Link to={`/places/${sponsor.businessSlug}`}>{sponsor.businessName}</Link>
        {sponsor.message ? <span className="muted"> · {sponsor.message}</span> : null}
      </span>
    </div>
  );
}

// File: web/src/components/SponsorBanner.tsx
// End of file