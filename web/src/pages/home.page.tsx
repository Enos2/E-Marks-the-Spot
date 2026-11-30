/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/home.page.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The Home page (/) of the E Marks the Spot website. Visitors see a landing page that explains the idea; signed-in members see their
 *   personal dashboard.
 *
 * DETAILED EXPLANATION:
 *   LANDING PAGE (signed out): headline, "Create your account" / "Sign in" buttons and six feature cards (mark the spot, trace footsteps, keep the
 *   memory, social, treasure hunts, the "I am lost" button).
 *   DASHBOARD (signed in), loaded from the server in two calls:
 *     - "On this day": the member's own marks from this date in earlier years (marksApi.memoriesToday).
 *     - Recommendations in ONE call (recommendationsApi.home): "For you", "Trending", "People to follow" and "Hunts you may like".
 *   Quick actions: Mark this spot, Explore, Hunts, My Marks.
 *   LOCATION: recommendations work without location. The button "Use my location for better suggestions" reads the GPS ONLY when pressed and
 *   reloads the suggestions with a "near me" boost; the position is not stored. Marks with a hidden location never gain a proximity boost.
 *   The page also registers itself in the top menu through its `route` object (page-registry.ts).
 *
 * CONNECTS TO: lib/endpoints.ts (recommendationsApi, marksApi), lib/hooks.ts, components/MarkCard.tsx, components/ui.tsx.
 *
 * AI NOTE: Links go to /marks/new, /explore, /hunts, /my-marks, /marks/:id and /u/:username, pages added in later stages.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import MarkCard from "../components/MarkCard";
import { Avatar, EmptyState, Notice, PageHeader, Spinner } from "../components/ui";
import { useAuth } from "../lib/auth";
import { marksApi, recommendationsApi } from "../lib/endpoints";
import { getBrowserPosition, useAsync } from "../lib/hooks";
import type { PageRoute } from "../lib/page-registry";

export const route: PageRoute = { path: "/", access: "public", title: "Home", nav: { label: "Home", order: 10 } };

const FEATURES = [
  { icon: "📍", title: "Mark the spot", text: "Pin the exact place you have been, with the date, a description and how you got there." },
  { icon: "👣", title: "Trace your footsteps", text: "Record the trail you walked so you can find the spot again, even if you are bad with directions." },
  { icon: "📸", title: "Keep the memory", text: "Add photos to each mark and share them with friends, or keep everything private." },
  { icon: "💬", title: "Like, comment, reshare", text: "Follow explorers, see their favourite places and restaurants, and join the conversation." },
  { icon: "🗺️", title: "Treasure hunts", text: "Create open or invite-only hunts with friends, with checkpoints and a built-in chat." },
  { icon: "🆘", title: "I am lost button", text: "Alert trusted contacts and nearby helpers when you need directions or help." },
];

function Landing() {
  return (
    <>
      <section className="hero">
        <h1>Mark the places you have been.</h1>
        <p>
          E Marks the Spot lets you pin your adventures to the map, keep the photos and stories, and share the fun with friends. Never lose a good
          memory or a good place again.
        </p>
        <div className="hero-actions">
          <Link to="/register" className="btn btn-primary">
            Create your account
          </Link>
          <Link to="/login" className="btn btn-secondary">
            Sign in
          </Link>
        </div>
      </section>
      <section className="grid" aria-label="What you can do">
        {FEATURES.map((f) => (
          <article className="card" key={f.title}>
            <div className="card-icon" aria-hidden="true">
              {f.icon}
            </div>
            <h3>{f.title}</h3>
            <p className="muted">{f.text}</p>
          </article>
        ))}
      </section>
    </>
  );
}

function Dashboard() {
  const { user } = useAuth();
  const [position, setPosition] = useState<{ lat: number; lng: number } | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);

  const memories = useAsync(() => marksApi.memoriesToday(), []);
  const feed = useAsync(() => recommendationsApi.home(position ?? {}), [position?.lat, position?.lng]);

  async function useMyLocation() {
    setLocationError(null);
    try {
      const pos = await getBrowserPosition();
      setPosition({ lat: pos.lat, lng: pos.lng });
    } catch (err) {
      setLocationError(err instanceof Error ? err.message : "Could not read your location.");
    }
  }

  return (
    <>
      <PageHeader
        title={`Hello, ${user?.displayName ?? "explorer"} 👋`}
        subtitle="Ready to mark a new spot?"
        actions={
          <>
            <Link to="/marks/new" className="btn btn-primary">
              📍 Mark this spot
            </Link>
            <Link to="/explore" className="btn btn-secondary">
              🧭 Explore
            </Link>
            <Link to="/hunts" className="btn btn-secondary">
              🗺️ Hunts
            </Link>
          </>
        }
      />

      {memories.data && memories.data.items.length > 0 ? (
        <section>
          <h2 className="section-title">On this day ✨</h2>
          <div className="cards-grid">
            {memories.data.items.slice(0, 3).map((m) => (
              <div key={m.id} className="stack">
                <MarkCard mark={m} />
                <span className="muted small">
                  {m.yearsAgo} year{m.yearsAgo === 1 ? "" : "s"} ago
                </span>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <div className="spread" style={{ marginTop: 28 }}>
        <h2 className="section-title" style={{ margin: 0 }}>
          For you
        </h2>
        <button type="button" className="btn btn-ghost" onClick={() => void useMyLocation()}>
          {position ? "📍 Using your location" : "Use my location for better suggestions"}
        </button>
      </div>
      {locationError ? <Notice kind="warn">{locationError}</Notice> : null}

      {feed.loading && !feed.data ? <Spinner label="Finding places for you..." /> : null}
      {feed.error ? <Notice kind="error">{feed.error}</Notice> : null}

      {feed.data ? (
        <>
          {feed.data.forYou.length > 0 ? (
            <div className="cards-grid" style={{ marginTop: 12 }}>
              {feed.data.forYou.map((m) => (
                <MarkCard key={m.id} mark={m} />
              ))}
            </div>
          ) : (
            <div style={{ marginTop: 12 }}>
              <EmptyState
                icon="🌍"
                title="Nothing to suggest yet"
                action={
                  <Link to="/marks/new" className="btn btn-primary">
                    Mark your first spot
                  </Link>
                }
              >
                As more people share public marks, suggestions will appear here.
              </EmptyState>
            </div>
          )}

          {feed.data.trending.length > 0 ? (
            <>
              <h2 className="section-title">Trending now 🔥</h2>
              <div className="cards-grid">
                {feed.data.trending.map((m) => (
                  <MarkCard key={m.id} mark={m} />
                ))}
              </div>
            </>
          ) : null}

          {feed.data.people.length > 0 ? (
            <>
              <h2 className="section-title">Explorers to follow</h2>
              <div className="card">
                {feed.data.people.map((p) => (
                  <div className="person-row" key={p.id}>
                    <Avatar person={p} size={40} />
                    <div>
                      <Link to={`/u/${p.username}`}>
                        <strong>{p.displayName}</strong>
                      </Link>
                      <div className="muted small">
                        @{p.username} · {p.reason}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : null}

          {feed.data.hunts.length > 0 ? (
            <>
              <h2 className="section-title">Treasure hunts you may like 🗺️</h2>
              <div className="cards-grid">
                {feed.data.hunts.map((h) => (
                  <Link to={`/hunts/${h.id}`} key={h.id} className="card">
                    <h3>{h.title}</h3>
                    <p className="muted small">
                      by {h.owner.displayName} · {h.counts.players} players · {h.counts.checkpoints} checkpoints
                    </p>
                    {h.description ? <p className="muted">{h.description.slice(0, 120)}</p> : null}
                  </Link>
                ))}
              </div>
            </>
          ) : null}
        </>
      ) : null}
    </>
  );
}

export default function HomePage() {
  const { status } = useAuth();
  if (status === "loading") return <Spinner label="Loading..." />;
  return status === "authenticated" ? <Dashboard /> : <Landing />;
}

// File: web/src/pages/home.page.tsx
// End of file