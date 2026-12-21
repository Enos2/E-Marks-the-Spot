/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/hunt-detail.page.tsx
 * STATUS: UPDATED FILE - shows the "Sponsored by <business>" label (components/SponsorBanner.tsx) under the title when an approved, live sponsor exists. Nothing else changed.
 *
 * PURPOSE:
 *   The page of one treasure hunt (/hunts/:id). It shows the right things for who is looking: a visitor, a player, an organiser or the creator.
 *
 * DETAILED EXPLANATION:
 *   NOT A MEMBER YET: the hunt's summary and the way in - "Join" (open hunts), "Request to join" or a JOIN CODE (invite-only hunts), or Accept / Decline when invited.
 *   Removed people are told they were removed.
 *   MEMBERS see tabs:
 *     OVERVIEW      description, key facts (status, who can join, how clues unlock, times, players, checkpoints), the public start area on a map, a link to share, and
 *                   actions: Leave (players); Edit details, Start hunt, End hunt, Delete (creator).
 *     PLAY          (players and organisers, once the hunt is not a draft) clues, hints and GPS finds. See components/hunts/PlayPanel.tsx.
 *     CHECKPOINTS   (creator and organisers) the checkpoints and, for the creator before the start, the editor with AI ideas.
 *     PLAYERS       the list and, for organisers, invitations, approvals, announcements and the join code.
 *     CHAT          the group chat.     LEADERBOARD   points ranking.
 *   SPONSOR: when a local business sponsors the hunt (approved by a moderator, listing live), a "Sponsored by ..." card appears under the title for everybody. It is always labelled.
 *   LIFE CYCLE (creator): draft -> Start hunt (needs at least one checkpoint; players are notified) -> live -> End hunt (final results) .
 *   Starting and ending ask for confirmation. Deleting a hunt hides it from everyone.
 *
 * CONNECTS TO: components/hunts/* (HuntForm, PlayPanel, CheckpointsEditor, MembersPanel, ChatPanel, Leaderboard), components/SponsorBanner.tsx, components/MapView.tsx, lib/endpoints.ts (huntsApi).
 *
 * AI NOTE: The server decides every permission. The tabs only hide what a person cannot use.
 */
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import ChatPanel from "../components/hunts/ChatPanel";
import CheckpointsEditor from "../components/hunts/CheckpointsEditor";
import HuntForm, { buildUpdateHuntInput, valuesFromHunt, type HuntFormValues } from "../components/hunts/HuntForm";
import Leaderboard from "../components/hunts/Leaderboard";
import MembersPanel from "../components/hunts/MembersPanel";
import PlayPanel from "../components/hunts/PlayPanel";
import MapView from "../components/MapView";
import SponsorBanner from "../components/SponsorBanner";
import { EmptyState, Modal, Notice, PageHeader, Spinner, Tabs } from "../components/ui";
import { describeError } from "../lib/api";
import { huntsApi, type HuntSummary } from "../lib/endpoints";
import { formatDateTime } from "../lib/format";
import type { PageRoute } from "../lib/page-registry";
import "../styles/hunts.css";

export const route: PageRoute = { path: "/hunts/:id", access: "auth", title: "Hunt" };

type TabId = "overview" | "play" | "checkpoints" | "players" | "chat" | "leaderboard";

export default function HuntDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [hunt, setHunt] = useState<HuntSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [tab, setTab] = useState<TabId | null>(null);
  const [busy, setBusy] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await huntsApi.get(id);
      setHunt(result.hunt);
      setError(null);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    setLoading(true);
    setTab(null);
    void load();
  }, [load]);

  if (loading && !hunt) return <Spinner label="Opening the hunt..." />;
  if (error || !hunt) {
    return (
      <EmptyState
        icon="🗺️"
        title="Hunt not found"
        action={
          <Link to="/hunts" className="btn btn-primary">
            Back to hunts
          </Link>
        }
      >
        {error ?? "It may be private, or it may have been removed."}
      </EmptyState>
    );
  }

  const me = hunt.me;
  const isMember = me.status === "active";
  const isOwner = me.isOwner;
  const draft = hunt.status === "draft";
  const canPlay = isMember && !isOwner && !draft;

  const tabs: Array<{ id: TabId; label: string }> = [{ id: "overview", label: "Overview" }];
  if (canPlay) tabs.push({ id: "play", label: "Play" });
  if (me.isManager) tabs.push({ id: "checkpoints", label: "Checkpoints" });
  if (isMember) tabs.push({ id: "players", label: "Players" });
  if (isMember) tabs.push({ id: "chat", label: "Chat" });
  if (isMember && !draft) tabs.push({ id: "leaderboard", label: "Leaderboard" });
  const wanted: TabId = tab ?? (canPlay && hunt.status === "active" ? "play" : "overview");
  const active: TabId = tabs.some((t) => t.id === wanted) ? wanted : "overview";

  async function act(action: () => Promise<unknown>, success?: string) {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      if (success) setMessage(success);
      await load();
    } catch (err) {
      setMessage(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit(values: HuntFormValues) {
    if (!hunt) return;
    setEditError(null);
    setBusy(true);
    try {
      const result = await huntsApi.update(hunt.id, buildUpdateHuntInput(values, hunt.status === "draft"));
      setHunt(result.hunt);
      setEditOpen(false);
    } catch (err) {
      setEditError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  const link = `${window.location.origin}/hunts/${hunt.id}`;
  const statusLabel = draft ? "Draft" : hunt.status === "active" ? "Live" : "Ended";

  return (
    <div className="stack">
      <PageHeader
        title={hunt.title}
        subtitle={`${statusLabel} · ${hunt.visibility === "open" ? "Open to everyone" : "Invite only"} · by ${hunt.owner.displayName}`}
      />
      <SponsorBanner huntId={hunt.id} />
      {message ? <Notice kind="info">{message}</Notice> : null}

      {!isMember ? (
        <div className="card stack">
          {hunt.description ? <p className="pre-wrap" style={{ margin: 0 }}>{hunt.description}</p> : null}
          <div className="hunt-meta">
            <span>👥 {hunt.counts.players} players</span>
            <span>📍 {hunt.counts.checkpoints} checkpoints</span>
            <span>{hunt.revealMode === "sequential" ? "Clues unlock one at a time" : "All clues at once"}</span>
          </div>

          {me.status === "removed" ? <Notice kind="error">You were removed from this hunt.</Notice> : null}
          {me.status === "requested" ? <Notice kind="info">Your request to join was sent. The organisers will answer soon.</Notice> : null}

          {me.status === "invited" ? (
            <div className="row">
              <strong>You were invited!</strong>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void act(() => huntsApi.acceptInvitation(hunt.id))}>
                Accept
              </button>
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void act(async () => { await huntsApi.declineInvitation(hunt.id); navigate("/hunts"); })}>
                Decline
              </button>
            </div>
          ) : null}

          {me.status !== "removed" && me.status !== "invited" && me.status !== "requested" && hunt.status !== "ended" ? (
            hunt.visibility === "open" && hunt.status === "active" ? (
              <div>
                <button type="button" className="btn btn-primary btn-lg" disabled={busy} onClick={() => void act(() => huntsApi.join(hunt.id), "You joined the hunt!")}>
                  Join this hunt
                </button>
              </div>
            ) : (
              <div className="stack">
                <div className="row">
                  <div className="field grow">
                    <label htmlFor="join-code">Have a join code?</label>
                    <input id="join-code" type="text" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" />
                  </div>
                  <button type="button" className="btn btn-primary" disabled={busy || code.trim().length < 4} onClick={() => void act(() => huntsApi.join(hunt.id, code.trim()), "You joined the hunt!")}>
                    Join with code
                  </button>
                </div>
                <div>
                  <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void act(() => huntsApi.requestJoin(hunt.id), "Request sent.")}>
                    Request to join
                  </button>
                </div>
              </div>
            )
          ) : null}
        </div>
      ) : (
        <>
          <Tabs<TabId> tabs={tabs} active={active} onChange={setTab} />

          {active === "overview" ? (
            <div className="stack">
              <div className="card stack">
                {hunt.description ? <p className="pre-wrap" style={{ margin: 0 }}>{hunt.description}</p> : <p className="muted" style={{ margin: 0 }}>No description.</p>}
                <ul className="fact-list">
                  <li>
                    <span className="muted">Status</span>
                    <strong>{statusLabel}</strong>
                  </li>
                  <li>
                    <span className="muted">Who can join</span>
                    <strong>{hunt.visibility === "open" ? "Open to everyone" : "Invite only"}</strong>
                  </li>
                  <li>
                    <span className="muted">Clues</span>
                    <strong>{hunt.revealMode === "sequential" ? "One at a time" : "All at once"}</strong>
                  </li>
                  <li>
                    <span className="muted">Starts</span>
                    <strong>{hunt.startsAt ? formatDateTime(hunt.startsAt) : "When the creator starts it"}</strong>
                  </li>
                  <li>
                    <span className="muted">Ends</span>
                    <strong>{hunt.endsAt ? formatDateTime(hunt.endsAt) : "No end time"}</strong>
                  </li>
                  <li>
                    <span className="muted">Players</span>
                    <strong>
                      {hunt.counts.players}
                      {hunt.maxPlayers ? ` of ${hunt.maxPlayers}` : ""}
                    </strong>
                  </li>
                  <li>
                    <span className="muted">Checkpoints</span>
                    <strong>{hunt.counts.checkpoints}</strong>
                  </li>
                </ul>
              </div>

              {hunt.areaHint ? (
                <MapView height={240} center={{ lat: hunt.areaHint.lat, lng: hunt.areaHint.lng }} zoom={12} circle={hunt.areaHint.radiusM ? { lat: hunt.areaHint.lat, lng: hunt.areaHint.lng, radiusM: hunt.areaHint.radiusM } : null} fit />
              ) : null}

              {hunt.visibility === "open" ? (
                <div className="card row">
                  <span className="muted small grow">Share this hunt: {link}</span>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      void navigator.clipboard.writeText(link);
                      setCopied(true);
                    }}
                  >
                    {copied ? "Copied!" : "Copy link"}
                  </button>
                </div>
              ) : null}

              <div className="row">
                {isOwner ? (
                  <>
                    <button type="button" className="btn btn-secondary" onClick={() => setEditOpen(true)}>
                      ✏️ Edit details
                    </button>
                    {draft ? (
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm("Start the hunt now? Checkpoints can no longer be changed and players will be notified.")) void act(() => huntsApi.start(hunt.id), "The hunt is live!");
                        }}
                      >
                        ▶ Start hunt
                      </button>
                    ) : null}
                    {hunt.status === "active" ? (
                      <button
                        type="button"
                        className="btn btn-danger"
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm("End the hunt now? Nobody can find more checkpoints afterwards.")) void act(() => huntsApi.end(hunt.id), "The hunt has ended.");
                        }}
                      >
                        ⏹ End hunt
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={busy}
                      onClick={() => {
                        if (window.confirm("Delete this hunt? It will disappear for everyone.")) void act(async () => { await huntsApi.remove(hunt.id); navigate("/hunts", { replace: true }); });
                      }}
                    >
                      🗑️ Delete
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm("Leave this hunt?")) void act(async () => { await huntsApi.leave(hunt.id); navigate("/hunts", { replace: true }); });
                    }}
                  >
                    Leave hunt
                  </button>
                )}
              </div>
            </div>
          ) : null}

          {active === "play" ? <PlayPanel huntId={hunt.id} huntStatus={hunt.status} isOwner={isOwner} /> : null}
          {active === "checkpoints" ? <CheckpointsEditor hunt={hunt} canEdit={isOwner && draft} onChanged={() => void load()} /> : null}
          {active === "players" ? <MembersPanel hunt={hunt} onChanged={() => void load()} /> : null}
          {active === "chat" ? <ChatPanel huntId={hunt.id} canModerate={me.isManager} /> : null}
          {active === "leaderboard" ? <Leaderboard huntId={hunt.id} /> : null}
        </>
      )}

      <Modal open={editOpen} title="Edit hunt" onClose={() => setEditOpen(false)} wide>
        <HuntForm initial={valuesFromHunt(hunt)} locked={!draft} busy={busy} error={editError} submitLabel="Save changes" onSubmit={(v) => void saveEdit(v)} />
      </Modal>
    </div>
  );
}

// File: web/src/pages/hunt-detail.page.tsx
// End of file