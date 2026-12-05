/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/profile.page.tsx
 * STATUS: UPDATED FILE - adds a "Collections" tab next to the marks (the collections of that person which the viewer may see).
 *
 * PURPOSE:
 *   The profile page of a person (/u/<username>): who they are, how many marks and followers they have, and the marks and collections they share with the viewer.
 *
 * DETAILED EXPLANATION:
 *   - HEADER: profile picture, name, @username, bio, join date, and three counts: public marks, followers, following. Clicking Followers or Following opens
 *     the list (20 at a time). A person with "approve followers" switched on shows their lists only to approved followers.
 *   - YOUR OWN PROFILE shows "Edit profile" (opens Settings). OTHER PEOPLE'S profiles show: Follow (or "Requested" when the person approves followers first,
 *     or "Following" with an Unfollow action), a note when they follow you or you are friends (follow each other), Block / Unblock, and Report.
 *   - TABS: MARKS (the marks of that person that THE VIEWER may see, as cards, 12 at a time; hidden-location marks show only an approximate area) and COLLECTIONS (their
 *     collections the viewer may see, as cards, 12 at a time; the card counts only marks the viewer may see).
 *   - BLOCKING hides both people from each other everywhere and removes any follows. A blocked or unknown person shows "not found" (the server never
 *     says why).
 *
 * CONNECTS TO: lib/endpoints.ts (usersApi.profile, marksApi.byUser, socialApi), lib/collections-api.ts, components/MarkCard.tsx, CollectionCard.tsx, ReportDialog.tsx, ui.tsx.
 *
 * AI NOTE: The relationship flags come from the server; update them locally after an action so the buttons react at once.
 */
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import CollectionCard from "../components/CollectionCard";
import MarkCard from "../components/MarkCard";
import ReportDialog from "../components/ReportDialog";
import { Avatar, EmptyState, LoadMore, Modal, Notice, Spinner, Tabs } from "../components/ui";
import { describeError } from "../lib/api";
import { collectionsApi, type Collection } from "../lib/collections-api";
import { marksApi, socialApi, usersApi, type PersonSummary, type PublicMark, type PublicProfile } from "../lib/endpoints";
import { formatDate } from "../lib/format";
import type { PageRoute } from "../lib/page-registry";
import "../styles/pages.css";

export const route: PageRoute = { path: "/u/:username", access: "auth", title: "Profile" };

type ListKind = "followers" | "following";
type ProfileTab = "marks" | "collections";

export default function ProfilePage() {
  const { username = "" } = useParams();
  const navigate = useNavigate();

  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [tab, setTab] = useState<ProfileTab>("marks");

  const [marks, setMarks] = useState<PublicMark[]>([]);
  const [marksNext, setMarksNext] = useState<string | null>(null);
  const [marksLoading, setMarksLoading] = useState(false);

  const [collections, setCollections] = useState<Collection[]>([]);
  const [collectionsNext, setCollectionsNext] = useState<string | null>(null);
  const [collectionsLoading, setCollectionsLoading] = useState(false);
  const [collectionsLoaded, setCollectionsLoaded] = useState(false);

  const [listKind, setListKind] = useState<ListKind | null>(null);
  const [people, setPeople] = useState<PersonSummary[]>([]);
  const [peopleNext, setPeopleNext] = useState<string | null>(null);
  const [peopleError, setPeopleError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await usersApi.profile(username);
      setProfile(result.user);
      setError(null);
    } catch (err) {
      setProfile(null);
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [username]);

  useEffect(() => {
    setLoading(true);
    setMarks([]);
    setCollections([]);
    setCollectionsLoaded(false);
    setTab("marks");
    void load();
  }, [load]);

  async function loadMarks(cursor?: string) {
    if (!profile) return;
    setMarksLoading(true);
    try {
      const page = await marksApi.byUser(profile.id, { limit: 12, ...(cursor ? { cursor } : {}) });
      setMarks((previous) => (cursor ? [...previous, ...page.items] : page.items));
      setMarksNext(page.nextCursor);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setMarksLoading(false);
    }
  }

  async function loadCollections(cursor?: string) {
    if (!profile) return;
    setCollectionsLoading(true);
    try {
      const page = await collectionsApi.byUser(profile.id, { limit: 12, ...(cursor ? { cursor } : {}) });
      setCollections((previous) => (cursor ? [...previous, ...page.items] : page.items));
      setCollectionsNext(page.nextCursor);
      setCollectionsLoaded(true);
    } catch (err) {
      setMessage(describeError(err));
    } finally {
      setCollectionsLoading(false);
    }
  }

  useEffect(() => {
    if (profile) void loadMarks();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.id]);

  useEffect(() => {
    if (profile && tab === "collections" && !collectionsLoaded && !collectionsLoading) void loadCollections();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, profile?.id]);

  async function loadPeople(kind: ListKind, cursor?: string) {
    if (!profile) return;
    try {
      const params = { limit: 20, ...(cursor ? { cursor } : {}) };
      const page = kind === "followers" ? await socialApi.followers(profile.id, params) : await socialApi.following(profile.id, params);
      setPeople((previous) => (cursor ? [...previous, ...page.items] : page.items));
      setPeopleNext(page.nextCursor);
      setPeopleError(null);
    } catch (err) {
      setPeopleError(describeError(err));
    }
  }

  async function openList(kind: ListKind) {
    setListKind(kind);
    setPeople([]);
    setPeopleNext(null);
    await loadPeople(kind);
  }

  async function follow() {
    if (!profile) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await socialApi.follow(profile.id);
      const accepted = result.status === "accepted";
      setProfile({
        ...profile,
        relationship: { ...profile.relationship, iFollow: accepted, iRequested: !accepted, isFriend: accepted && profile.relationship.followsMe },
        counts: { ...profile.counts, followers: profile.counts.followers + (accepted && !profile.relationship.iFollow ? 1 : 0) },
      });
    } catch (err) {
      setMessage(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function unfollow() {
    if (!profile) return;
    setBusy(true);
    try {
      await socialApi.unfollow(profile.id);
      setProfile({
        ...profile,
        relationship: { ...profile.relationship, iFollow: false, iRequested: false, isFriend: false },
        counts: { ...profile.counts, followers: Math.max(0, profile.counts.followers - (profile.relationship.iFollow ? 1 : 0)) },
      });
    } catch (err) {
      setMessage(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function toggleBlock() {
    if (!profile) return;
    const blocking = !profile.relationship.iBlocked;
    if (blocking && !window.confirm(`Block @${profile.username}? You will not see each other's marks, and any follows are removed.`)) return;
    setBusy(true);
    try {
      if (blocking) {
        await socialApi.block(profile.id);
        navigate("/", { replace: true });
      } else {
        await socialApi.unblock(profile.id);
        await load();
      }
    } catch (err) {
      setMessage(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  if (loading && !profile) return <Spinner label="Opening profile..." />;
  if (error || !profile) {
    return (
      <EmptyState
        icon="👤"
        title="Profile not found"
        action={
          <Link to="/" className="btn btn-primary">
            Back to Home
          </Link>
        }
      >
        {error ?? "This person may not exist, or you may not be able to see them."}
      </EmptyState>
    );
  }

  const rel = profile.relationship;
  const memberSince = formatDate(profile.joinedAt);

  return (
    <div className="stack">
      {message ? <Notice kind="info">{message}</Notice> : null}

      <section className="card profile-head">
        <Avatar person={profile} size={96} />
        <div className="profile-info">
          <h1>{profile.displayName}</h1>
          <div className="muted">
            @{profile.username} · Joined {memberSince}
          </div>
          <div className="row" style={{ marginTop: 6 }}>
            {rel.isFriend ? <span className="badge">Friends</span> : rel.followsMe ? <span className="badge badge-neutral">Follows you</span> : null}
            {profile.followPolicy === "approval" ? <span className="badge badge-neutral">Approves followers</span> : null}
          </div>
          {profile.bio ? <p className="pre-wrap" style={{ marginTop: 10 }}>{profile.bio}</p> : null}
          <div className="profile-stats">
            <div className="profile-stat">
              <strong>{profile.counts.publicMarks}</strong>
              <span className="muted small">public marks</span>
            </div>
            <button type="button" className="profile-stat" onClick={() => void openList("followers")}>
              <strong>{profile.counts.followers}</strong>
              <span className="muted small">followers</span>
            </button>
            <button type="button" className="profile-stat" onClick={() => void openList("following")}>
              <strong>{profile.counts.following}</strong>
              <span className="muted small">following</span>
            </button>
          </div>
        </div>
        <div className="row">
          {profile.isMe ? (
            <Link to="/settings" className="btn btn-secondary">
              Edit profile
            </Link>
          ) : (
            <>
              {rel.iFollow ? (
                <button type="button" className="btn btn-secondary" onClick={() => void unfollow()} disabled={busy}>
                  ✓ Following
                </button>
              ) : rel.iRequested ? (
                <button type="button" className="btn btn-secondary" onClick={() => void unfollow()} disabled={busy} title="Cancel the request">
                  Requested
                </button>
              ) : (
                <button type="button" className="btn btn-primary" onClick={() => void follow()} disabled={busy || rel.iBlocked}>
                  Follow
                </button>
              )}
              <button type="button" className="btn btn-ghost" onClick={() => void toggleBlock()} disabled={busy}>
                {rel.iBlocked ? "Unblock" : "Block"}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setReportOpen(true)}>
                🚩 Report
              </button>
            </>
          )}
        </div>
      </section>

      <Tabs<ProfileTab>
        tabs={[
          { id: "marks", label: "Marks" },
          { id: "collections", label: "Collections" },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === "marks" ? (
        <>
          {marks.length === 0 && !marksLoading ? (
            <EmptyState icon="📍" title="No marks to show">
              {profile.isMe ? "Mark your first spot to see it here." : "This person has not shared any marks you can see."}
            </EmptyState>
          ) : null}
          <div className="cards-grid">
            {marks.map((m) => (
              <MarkCard key={m.id} mark={m} />
            ))}
          </div>
          <LoadMore hasMore={marksNext !== null} loading={marksLoading} onClick={() => void loadMarks(marksNext ?? undefined)} />
        </>
      ) : (
        <>
          {collectionsLoading && collections.length === 0 ? <Spinner label="Loading collections..." /> : null}
          {collectionsLoaded && collections.length === 0 ? (
            <EmptyState icon="🗂️" title="No collections to show">
              {profile.isMe ? (
                <>
                  Create one on the <Link to="/collections">Collections</Link> page.
                </>
              ) : (
                "This person has no collections you can see."
              )}
            </EmptyState>
          ) : null}
          <div className="cards-grid">
            {collections.map((c) => (
              <CollectionCard key={c.id} collection={c} showOwner={!profile.isMe} />
            ))}
          </div>
          <LoadMore hasMore={collectionsNext !== null} loading={collectionsLoading} onClick={() => void loadCollections(collectionsNext ?? undefined)} />
        </>
      )}

      <Modal open={listKind !== null} title={listKind === "followers" ? "Followers" : "Following"} onClose={() => setListKind(null)}>
        {peopleError ? <Notice kind="info">{peopleError}</Notice> : null}
        {people.length === 0 && !peopleError ? <p className="muted">Nobody to show.</p> : null}
        {people.map((p) => (
          <div className="person-row" key={p.id}>
            <Avatar person={p} size={40} />
            <div>
              <Link to={`/u/${p.username}`} onClick={() => setListKind(null)}>
                <strong>{p.displayName}</strong>
              </Link>
              <div className="muted small">@{p.username}</div>
            </div>
          </div>
        ))}
        <LoadMore hasMore={peopleNext !== null} onClick={() => listKind && void loadPeople(listKind, peopleNext ?? undefined)} />
      </Modal>

      <ReportDialog open={reportOpen} onClose={() => setReportOpen(false)} targetType="user" targetId={profile.id} />
    </div>
  );
}

// File: web/src/pages/profile.page.tsx
// End of file