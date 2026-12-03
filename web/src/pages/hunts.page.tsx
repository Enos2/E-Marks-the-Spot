/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/hunts.page.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The Hunts page (/hunts): find treasure hunts to join, see the hunts you made or joined, and answer invitations.
 *
 * DETAILED EXPLANATION:
 *   THREE TABS
 *     DISCOVER     open, running hunts made by other people, newest first. "Use my location" shows only hunts whose public start area is within 50 km of you (the GPS is
 *                  read only when pressed). 12 at a time with "Load more".
 *     MY HUNTS     hunts you created or joined, with a filter for draft / live / ended.
 *     INVITATIONS  hunts you were invited to, with Accept and Decline.
 *   Each card shows the title, status (Draft, Live, Ended), who can join, the creator, how many players and checkpoints, and your own role. A card opens the hunt page.
 *   "＋ Create a hunt" opens the creation page. The page appears in the menu as "Hunts".
 *
 * CONNECTS TO: lib/endpoints.ts (huntsApi), lib/hooks.ts, components/ui.tsx.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { EmptyState, LoadMore, Notice, PageHeader, Spinner, Tabs } from "../components/ui";
import { describeError } from "../lib/api";
import { huntsApi, type HuntSummary } from "../lib/endpoints";
import { formatDate } from "../lib/format";
import { getBrowserPosition, useAsync } from "../lib/hooks";
import type { PageRoute } from "../lib/page-registry";
import "../styles/hunts.css";

export const route: PageRoute = { path: "/hunts", access: "auth", title: "Hunts", nav: { label: "Hunts", order: 40 } };

type TabId = "discover" | "mine" | "invitations";

function statusBadge(status: HuntSummary["status"]) {
  if (status === "active") return <span className="badge">Live</span>;
  if (status === "draft") return <span className="badge badge-warn">Draft</span>;
  return <span className="badge badge-neutral">Ended</span>;
}

function roleBadge(h: HuntSummary) {
  if (h.me.isOwner) return <span className="badge badge-neutral">You created it</span>;
  if (h.me.status === "active") return <span className="badge badge-neutral">{h.me.role === "organizer" ? "Organiser" : "Playing"}</span>;
  if (h.me.status === "invited") return <span className="badge badge-warn">Invited</span>;
  if (h.me.status === "requested") return <span className="badge badge-warn">Requested</span>;
  return null;
}

function HuntCard({ hunt }: { hunt: HuntSummary }) {
  return (
    <Link to={`/hunts/${hunt.id}`} className="card hunt-card">
      <div className="row">
        {statusBadge(hunt.status)}
        <span className="badge badge-neutral">{hunt.visibility === "open" ? "🌍 Open" : "🔒 Invite only"}</span>
        {roleBadge(hunt)}
      </div>
      <h3>{hunt.title}</h3>
      {hunt.description ? <p className="muted" style={{ margin: 0 }}>{hunt.description.slice(0, 130)}</p> : null}
      <div className="hunt-meta">
        <span>by {hunt.owner.displayName}</span>
        <span>👥 {hunt.counts.players}{hunt.maxPlayers ? `/${hunt.maxPlayers}` : ""}</span>
        <span>📍 {hunt.counts.checkpoints} checkpoints</span>
        {hunt.startsAt ? <span>🗓️ {formatDate(hunt.startsAt)}</span> : null}
      </div>
    </Link>
  );
}

function DiscoverTab() {
  const [position, setPosition] = useState<{ lat: number; lng: number } | null>(null);
  const [locError, setLocError] = useState<string | null>(null);
  const [items, setItems] = useState<HuntSummary[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load(cursor?: string) {
    setLoading(true);
    try {
      const page = await huntsApi.discover({ limit: 12, ...(position ? { lat: position.lat, lng: position.lng } : {}), ...(cursor ? { cursor } : {}) });
      setItems((previous) => (cursor ? [...previous, ...page.items] : page.items));
      setNext(page.nextCursor);
      setError(null);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [position?.lat, position?.lng]);

  async function locate() {
    setLocError(null);
    try {
      const pos = await getBrowserPosition();
      setPosition({ lat: pos.lat, lng: pos.lng });
    } catch (err) {
      setLocError(err instanceof Error ? err.message : "Could not read your location.");
    }
  }

  return (
    <>
      <div className="row" style={{ marginBottom: 16 }}>
        <button type="button" className="btn btn-secondary" onClick={() => void locate()}>
          📍 {position ? "Showing hunts near you" : "Use my location"}
        </button>
        {position ? (
          <button type="button" className="btn btn-ghost" onClick={() => setPosition(null)}>
            Show all
          </button>
        ) : null}
      </div>
      {locError ? <Notice kind="warn">{locError}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
      {loading && items.length === 0 ? <Spinner label="Finding hunts..." /> : null}
      {!loading && items.length === 0 && !error ? (
        <EmptyState
          icon="🗺️"
          title="No open hunts right now"
          action={
            <Link to="/hunts/new" className="btn btn-primary">
              Create the first one
            </Link>
          }
        >
          Open hunts made by other explorers will appear here.
        </EmptyState>
      ) : null}
      <div className="cards-grid">
        {items.map((h) => (
          <HuntCard key={h.id} hunt={h} />
        ))}
      </div>
      <LoadMore hasMore={next !== null} loading={loading} onClick={() => void load(next ?? undefined)} />
    </>
  );
}

function MineTab() {
  const [status, setStatus] = useState<"" | "draft" | "active" | "ended">("");
  const [items, setItems] = useState<HuntSummary[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load(cursor?: string) {
    setLoading(true);
    try {
      const page = await huntsApi.mine({ limit: 12, ...(status ? { status } : {}), ...(cursor ? { cursor } : {}) });
      setItems((previous) => (cursor ? [...previous, ...page.items] : page.items));
      setNext(page.nextCursor);
      setError(null);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  return (
    <>
      <div className="filters">
        <div className="field">
          <label htmlFor="mine-status">Show</label>
          <select id="mine-status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="">All my hunts</option>
            <option value="draft">Drafts</option>
            <option value="active">Live</option>
            <option value="ended">Ended</option>
          </select>
        </div>
      </div>
      {error ? <Notice kind="error">{error}</Notice> : null}
      {loading && items.length === 0 ? <Spinner label="Loading your hunts..." /> : null}
      {!loading && items.length === 0 && !error ? (
        <EmptyState icon="🧭" title="No hunts here yet">
          Create a hunt, or join one from the Discover tab.
        </EmptyState>
      ) : null}
      <div className="cards-grid">
        {items.map((h) => (
          <HuntCard key={h.id} hunt={h} />
        ))}
      </div>
      <LoadMore hasMore={next !== null} loading={loading} onClick={() => void load(next ?? undefined)} />
    </>
  );
}

function InvitationsTab() {
  const invitations = useAsync(() => huntsApi.invitations(), []);
  const [error, setError] = useState<string | null>(null);

  async function answer(id: string, accept: boolean) {
    setError(null);
    try {
      if (accept) await huntsApi.acceptInvitation(id);
      else await huntsApi.declineInvitation(id);
      invitations.reload();
    } catch (err) {
      setError(describeError(err));
    }
  }

  return (
    <>
      {error ? <Notice kind="error">{error}</Notice> : null}
      {invitations.error ? <Notice kind="error">{invitations.error}</Notice> : null}
      {invitations.loading && !invitations.data ? <Spinner label="Loading invitations..." /> : null}
      {invitations.data && invitations.data.items.length === 0 ? (
        <EmptyState icon="✉️" title="No invitations">
          When someone invites you to a treasure hunt, it will show up here.
        </EmptyState>
      ) : null}
      <div className="cards-grid">
        {invitations.data?.items.map((h) => (
          <div className="card hunt-card" key={h.id}>
            <h3>
              <Link to={`/hunts/${h.id}`}>{h.title}</Link>
            </h3>
            <div className="hunt-meta">
              <span>from {h.owner.displayName}</span>
              <span>📍 {h.counts.checkpoints} checkpoints</span>
            </div>
            <div className="row">
              <button type="button" className="btn btn-primary" onClick={() => void answer(h.id, true)}>
                Accept
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => void answer(h.id, false)}>
                Decline
              </button>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

export default function HuntsPage() {
  const [tab, setTab] = useState<TabId>("discover");
  return (
    <>
      <PageHeader
        title="Treasure hunts"
        subtitle="Follow clues, find hidden spots and win rewards."
        actions={
          <Link to="/hunts/new" className="btn btn-primary">
            ＋ Create a hunt
          </Link>
        }
      />
      <Tabs<TabId>
        tabs={[
          { id: "discover", label: "Discover" },
          { id: "mine", label: "My hunts" },
          { id: "invitations", label: "Invitations" },
        ]}
        active={tab}
        onChange={setTab}
      />
      {tab === "discover" ? <DiscoverTab /> : null}
      {tab === "mine" ? <MineTab /> : null}
      {tab === "invitations" ? <InvitationsTab /> : null}
    </>
  );
}

// File: web/src/pages/hunts.page.tsx
// End of file