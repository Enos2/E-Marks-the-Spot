/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/home.page.tsx
 * STATUS: UPDATED FILE - shows the "Getting started" checklist (components/GettingStarted.tsx) to members who still have steps to do.
 *
 * PURPOSE:
 *   The Home page (/) of the E Marks the Spot website. Visitors see the landing page; members see their personal dashboard.
 *
 * DETAILED EXPLANATION:
 *   LANDING (signed out): the illustrated hero banner ("E-Marks the Spot - Discover. Explore. Remember."), buttons to create an account or sign in, the feature
 *   strip (Discover amazing places, Mark your memories, Join hunts and win rewards, Get help in emergencies, Be part of a thriving community) and six feature cards.
 *   DASHBOARD (signed in):
 *     - Hero banner with a greeting and the buttons "Mark a spot" and "Start exploring".
 *     - "Getting started" checklist (until the required steps are done or the member hides it): verify email, first mark, emergency contact, follow someone, interests, profile.
 *     - "What do you enjoy?" card (only for a new member who has not answered or skipped): picks make the feed useful from the first day.
 *     - LIVE MAP panel: pins for the trending and picked marks (marks with a hidden location are never drawn as exact pins). "Use my location" centres the map and
 *       also feeds the member's ROUGH location (about 1 km) to the ranking, which then favours places near them. The GPS is read only when pressed and is not stored.
 *     - FEATURED card (the top trending mark) and TRENDING list (4 marks with their likes), from the trending ranking.
 *     - PICKED FOR YOU: the ranked feed (12 at a time, "Load more"). Each card shows why it is there and has a "Show less" menu. A link opens "My feed" (/settings/feed).
 *     - Treasure hunt promo card, "On this day" memories, explorers to follow and hunts you may like.
 *   The page registers itself in the menu as "Home".
 *
 * CONNECTS TO: lib/feed-api.ts, lib/endpoints.ts (marksApi, recommendationsApi, huntsApi), components/MapView.tsx, FeedMarkCard.tsx, InterestPicker.tsx, GettingStarted.tsx, HeroArt.tsx, Icon.tsx, ui.tsx.
 *
 * AI NOTE: Links go to /marks/new, /explore, /hunts, /marks/:id, /hunts/:id, /u/:username and /settings/feed.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import FeedMarkCard from "../components/FeedMarkCard";
import GettingStarted from "../components/GettingStarted";
import HeroArt from "../components/HeroArt";
import Icon, { type IconName } from "../components/Icon";
import InterestPicker from "../components/InterestPicker";
import MapView, { type MapPinData } from "../components/MapView";
import MarkCard from "../components/MarkCard";
import { Avatar, EmptyState, LoadMore, Notice, Spinner } from "../components/ui";
import { describeError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { feedApi, type FeedItem } from "../lib/feed-api";
import { huntsApi, marksApi, recommendationsApi, type PublicMark } from "../lib/endpoints";
import { CATEGORY_LABEL, categoryEmoji, thumbnailUrl } from "../lib/format";
import { getBrowserPosition, useAsync } from "../lib/hooks";
import type { PageRoute } from "../lib/page-registry";

export const route: PageRoute = { path: "/", access: "public", title: "Home", nav: { label: "Home", order: 10 } };

const STRIP: Array<{ icon: IconName; title: string }> = [
  { icon: "compass", title: "Discover amazing places" },
  { icon: "pin", title: "Mark your memories" },
  { icon: "trophy", title: "Join hunts and win rewards" },
  { icon: "shield", title: "Get help in emergencies" },
  { icon: "users", title: "Be part of a thriving community" },
];

const FEATURES = [
  { icon: "📍", title: "Mark the spot", text: "Pin the exact place you have been, with the date, a description and how you got there." },
  { icon: "👣", title: "Trace your footsteps", text: "Record the trail you walked so you can find the spot again, even if you are bad with directions." },
  { icon: "📸", title: "Keep the memory", text: "Add photos to each mark and share them with friends, or keep everything private." },
  { icon: "💬", title: "Like, comment, reshare", text: "Follow explorers, see their favourite places and restaurants, and join the conversation." },
  { icon: "🗺️", title: "Treasure hunts", text: "Create open or invite-only hunts with friends, with checkpoints and a built-in chat." },
  { icon: "🆘", title: "I am lost button", text: "Alert trusted contacts and nearby helpers when you need directions or help." },
];

function HeroBanner({ tagline, text, children }: { tagline: string; text: string; children: ReactNode }) {
  return (
    <section className="hero-banner">
      <HeroArt />
      <div className="hero-copy">
        <h1 className="hero-title">
          E-Marks the <span className="spot">Spot</span>
        </h1>
        <div className="hero-eyebrow">{tagline}</div>
        <p className="hero-text">{text}</p>
        <div className="hero-actions">{children}</div>
      </div>
    </section>
  );
}

function FeatureStrip() {
  return (
    <section className="feature-strip" aria-label="What you can do">
      {STRIP.map((item) => (
        <div className="feature-item" key={item.title}>
          <span className="feature-icon">
            <Icon name={item.icon} size={22} />
          </span>
          <strong>{item.title}</strong>
        </div>
      ))}
    </section>
  );
}

function Landing() {
  return (
    <>
      <HeroBanner tagline="DISCOVER. EXPLORE. REMEMBER." text="Find amazing places, mark your memories, and be part of a community of explorers.">
        <Link to="/register" className="btn btn-primary btn-lg">
          Start exploring <Icon name="arrowRight" size={18} />
        </Link>
        <Link to="/login" className="btn btn-secondary btn-lg">
          Sign in
        </Link>
      </HeroBanner>
      <FeatureStrip />
      <section className="grid" aria-label="Features">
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

function pinFor(m: PublicMark): MapPinData {
  return {
    id: m.id,
    lat: m.location.lat,
    lng: m.location.lng,
    title: m.title,
    subtitle: `by @${m.owner.username}`,
    href: `/marks/${m.id}`,
    emoji: categoryEmoji(m.category),
  };
}

function Dashboard() {
  const { user } = useAuth();
  const [position, setPosition] = useState<{ lat: number; lng: number } | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);

  const trending = useAsync(() => feedApi.trending({ limit: 8 }), []);
  const memories = useAsync(() => marksApi.memoriesToday(), []);
  const people = useAsync(() => recommendationsApi.people(6), []);
  const hunts = useAsync(() => huntsApi.discover({ limit: 3 }), []);

  const [items, setItems] = useState<FeedItem[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [feedLoading, setFeedLoading] = useState(true);
  const [feedError, setFeedError] = useState<string | null>(null);

  async function loadFeed(cursor?: string) {
    setFeedLoading(true);
    try {
      const page = await feedApi.home({ limit: 12, ...(position ? { lat: position.lat, lng: position.lng } : {}), ...(cursor ? { cursor } : {}) });
      setItems((previous) => (cursor ? [...previous, ...page.items.filter((item) => !previous.some((p) => p.mark.id === item.mark.id))] : page.items));
      setNext(page.nextCursor);
      setFeedError(null);
    } catch (err) {
      setFeedError(describeError(err));
    } finally {
      setFeedLoading(false);
    }
  }

  useEffect(() => {
    void loadFeed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [position?.lat, position?.lng]);

  async function useMyLocation() {
    setLocationError(null);
    try {
      const pos = await getBrowserPosition();
      setPosition({ lat: pos.lat, lng: pos.lng });
    } catch (err) {
      setLocationError(err instanceof Error ? err.message : "Could not read your location.");
    }
  }

  const trendingMarks = (trending.data?.items ?? []).map((item) => item.mark);
  const featured = trendingMarks[0] ?? null;
  const trendingList = trendingMarks.slice(1, 5);
  const pins: MapPinData[] = [...trendingMarks, ...items.map((item) => item.mark)]
    .filter((m, index, all) => !m.location.approximate && all.findIndex((x) => x.id === m.id) === index)
    .slice(0, 40)
    .map(pinFor);

  return (
    <>
      <HeroBanner tagline="DISCOVER. EXPLORE. REMEMBER." text={`Welcome back, ${user?.displayName ?? "explorer"}. Ready to mark a new spot?`}>
        <Link to="/marks/new" className="btn btn-primary btn-lg">
          <Icon name="plus" size={18} /> Mark a spot
        </Link>
        <Link to="/explore" className="btn btn-secondary btn-lg">
          Start exploring <Icon name="arrowRight" size={18} />
        </Link>
      </HeroBanner>

      <GettingStarted />
      <InterestPicker mode="prompt" onSaved={() => void loadFeed()} />

      {locationError ? <Notice kind="warn">{locationError}</Notice> : null}
      {trending.error ? <Notice kind="error">{trending.error}</Notice> : null}

      <div className="dash-grid">
        <section className="panel" aria-label="Live map">
          <div className="panel-head">
            <span className="live-chip">Live map</span>
            <button type="button" className="btn btn-ghost" onClick={() => void useMyLocation()}>
              <Icon name="pin" size={16} /> {position ? "Using your location" : "Use my location"}
            </button>
          </div>
          <MapView height={300} pins={pins} fit={pins.length > 0 && !position} me={position} focus={position ? { ...position, zoom: 12, nonce: position.lat + position.lng } : null} />
        </section>

        <section className="panel" aria-label="Featured">
          {featured ? (
            <>
              <Link to={`/marks/${featured.id}`} className="featured-cover">
                {featured.media[0] ? <img src={thumbnailUrl(featured.media[0].url, 700)} alt={featured.title} /> : <span className="featured-emoji">{categoryEmoji(featured.category)}</span>}
                <span className="featured-badge">Featured</span>
              </Link>
              <div className="panel-body" style={{ paddingTop: 14 }}>
                <h3 style={{ margin: "0 0 4px" }}>{featured.title}</h3>
                <p className="muted small" style={{ margin: "0 0 8px" }}>
                  {featured.location.approximate ? "Approximate area" : featured.placeName ?? CATEGORY_LABEL[featured.category]} · by @{featured.owner.username}
                </p>
                {featured.description ? <p className="muted">{featured.description.slice(0, 110)}</p> : null}
                <Link to={`/marks/${featured.id}`} className="btn btn-primary btn-block">
                  Open this mark
                </Link>
              </div>
            </>
          ) : (
            <div className="panel-body" style={{ paddingTop: 16 }}>
              {trending.loading ? (
                <Spinner label="Finding what is trending..." />
              ) : (
                <EmptyState icon="✨" title="Nothing featured yet">
                  Public marks will appear here as people share them.
                </EmptyState>
              )}
            </div>
          )}
        </section>

        <section className="panel" aria-label="Trending">
          <div className="panel-head">
            <span>
              <Icon name="flame" size={18} /> Trending now
            </span>
            <Link to="/explore" className="small">
              View all
            </Link>
          </div>
          <div className="trend-list">
            {trendingList.length === 0 && !trending.loading ? <p className="muted small" style={{ padding: "0 16px 16px" }}>No trending marks yet.</p> : null}
            {trendingList.map((m) => (
              <Link key={m.id} to={`/marks/${m.id}`} className="trend-item">
                <span className="trend-thumb">{m.media[0] ? <img src={thumbnailUrl(m.media[0].url, 160)} alt="" loading="lazy" /> : categoryEmoji(m.category)}</span>
                <span className="trend-text">
                  <strong>{m.title}</strong>
                  <small>{m.location.approximate ? "Approximate area" : m.placeName ?? CATEGORY_LABEL[m.category]}</small>
                </span>
                <span className="trend-score">
                  <Icon name="flame" size={14} /> {m.stats.likes}
                </span>
              </Link>
            ))}
          </div>
        </section>
      </div>

      <div className="dash-grid-2">
        <section aria-label="Picked for you">
          <div className="spread" style={{ marginBottom: 12 }}>
            <h2 style={{ margin: 0, fontSize: "1.15rem" }}>Picked for you</h2>
            <Link to="/settings/feed" className="small">
              Tune your feed
            </Link>
          </div>
          {feedError ? <Notice kind="error">{feedError}</Notice> : null}
          {feedLoading && items.length === 0 ? <Spinner label="Choosing marks for you..." /> : null}
          {!feedLoading && items.length === 0 && !feedError ? (
            <EmptyState
              icon="🌍"
              title="Nothing to suggest yet"
              action={
                <Link to="/marks/new" className="btn btn-primary">
                  Mark your first spot
                </Link>
              }
            >
              As more people share public marks, and as you follow explorers and like marks, your picks will appear here.
            </EmptyState>
          ) : null}
          <div className="cards-grid">
            {items.map((item) => (
              <FeedMarkCard key={item.mark.id} item={item} />
            ))}
          </div>
          <LoadMore hasMore={next !== null} loading={feedLoading} onClick={() => void loadFeed(next ?? undefined)} />
        </section>

        <aside className="promo-card" aria-label="Treasure hunts">
          <Icon name="trophy" size={34} />
          <h3>Join a treasure hunt</h3>
          <p style={{ margin: 0 }}>Explore challenges, find hidden spots and win exciting rewards.</p>
          <Link to="/hunts" className="btn">
            View hunts <Icon name="arrowRight" size={16} />
          </Link>
        </aside>
      </div>

      {memories.data && memories.data.items.length > 0 ? (
        <>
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
        </>
      ) : null}

      {people.data && people.data.items.length > 0 ? (
        <>
          <h2 className="section-title">Explorers to follow</h2>
          <div className="card">
            {people.data.items.map((p) => (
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

      {hunts.data && hunts.data.items.length > 0 ? (
        <>
          <h2 className="section-title">Treasure hunts you may like</h2>
          <div className="cards-grid">
            {hunts.data.items.map((h) => (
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

      <FeatureStrip />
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