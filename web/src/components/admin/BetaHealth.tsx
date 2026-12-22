/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/admin/BetaHealth.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   "Beta health": the numbers an admin wants every morning during the closed beta, on one screen (shown at the top of Admin, Community).
 *
 * DETAILED EXPLANATION:
 *   - MEMBERS: active members, new members this week, members who signed in this week, how many have a verified email, and a bar chart of new members per day for the last 14 days (Nairobi days).
 *   - ACTIVITY: marks and hunts created this week, and how many public marks exist.
 *   - NEEDS YOU: support messages waiting (with the number of safety concerns and how long the oldest has waited), reports open, business listings and pictures waiting for review, open server
 *     errors. A number that needs attention is highlighted. Invite codes: how many are unused and how many were used.
 *   - Numbers only: no names and no emails. Needs the stats.read permission; for a role without it the section simply does not appear.
 *
 * CONNECTS TO: lib/onboarding-api.ts (adminBetaApi), lib/hooks.ts, styles/admin.css.
 */
import { useAsync } from "../../lib/hooks";
import { adminBetaApi } from "../../lib/onboarding-api";
import "../../styles/admin.css";

function Kpi({ label, value, hint, alert = false }: { label: string; value: string | number; hint?: string; alert?: boolean }) {
  return (
    <div className="card kpi" style={alert ? { borderColor: "var(--accent)" } : undefined}>
      <span className="muted small">{label}</span>
      <strong style={alert ? { color: "var(--accent)" } : undefined}>{value}</strong>
      {hint ? <span className="kpi-hint">{hint}</span> : null}
    </div>
  );
}

export default function BetaHealth() {
  const overview = useAsync(() => adminBetaApi.overview(), []);
  const o = overview.data;
  if (!o) return null;

  const max = Math.max(1, ...o.signupsPerDay.map((d) => d.n));
  const verifiedPercent = o.members > 0 ? Math.round((o.verifiedEmails / o.members) * 100) : 0;

  return (
    <div className="stack" style={{ marginBottom: 20 }}>
      <h2 className="section-title" style={{ margin: 0 }}>Beta health</h2>
      <div className="kpi-grid">
        <Kpi label="Active members" value={o.members} hint={`${verifiedPercent}% verified email`} />
        <Kpi label="New this week" value={o.newMembers7d} />
        <Kpi label="Signed in this week" value={o.activeMembers7d} />
        <Kpi label="Marks this week" value={o.marks7d} hint={`${o.publicMarks} public in total`} />
        <Kpi label="Hunts this week" value={o.hunts7d} />
        <Kpi label="Invites unused" value={o.invitesUnused} hint={`${o.invitesUsed} used`} />
      </div>

      <div className="card stack">
        <strong>New members per day (last 14 days)</strong>
        <div className="bar-chart" role="img" aria-label="New members per day">
          {o.signupsPerDay.map((d) => (
            <div className="bar-col" key={d.day} title={`${d.day}: ${d.n}`}>
              <div className="bar" style={{ height: `${(d.n / max) * 100}%` }} />
            </div>
          ))}
        </div>
        <div className="spread small muted">
          <span>{o.signupsPerDay[0]?.day}</span>
          <span>{o.signupsPerDay[o.signupsPerDay.length - 1]?.day}</span>
        </div>
      </div>

      <strong>Needs you</strong>
      <div className="kpi-grid">
        <Kpi label="Support waiting" value={o.supportOpen} hint={o.supportOpen > 0 ? `oldest ${o.supportOldestHours} h` : undefined} alert={o.supportOpen > 0} />
        <Kpi label="Safety concerns" value={o.supportSafetyOpen} alert={o.supportSafetyOpen > 0} />
        <Kpi label="Reports open" value={o.reportsOpen} alert={o.reportsOpen > 0} />
        <Kpi label="Listings to review" value={o.listingsPending} alert={o.listingsPending > 0} />
        <Kpi label="Pictures to review" value={o.picturesPending} alert={o.picturesPending > 0} />
        <Kpi label="Open server errors" value={o.errorsOpen} alert={o.errorsOpen > 0} />
      </div>
    </div>
  );
}

// File: web/src/components/admin/BetaHealth.tsx
// End of file