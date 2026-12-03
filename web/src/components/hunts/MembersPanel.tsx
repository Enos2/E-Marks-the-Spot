/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/hunts/MembersPanel.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The "Players" tab of a hunt: who is in it, and (for the creator and organisers) the tools to run the group.
 *
 * DETAILED EXPLANATION:
 *   EVERYONE IN THE HUNT sees the list of active players with their role (creator, organiser, player) and points.
 *   ORGANISERS AND THE CREATOR also see people who are invited or have asked to join, and can:
 *     - APPROVE a join request, or REMOVE a person (removed people cannot rejoin unless the creator invites them again; an organiser can only be removed by the creator);
 *     - INVITE someone by username (they get a notification and can accept or decline);
 *     - ANNOUNCE a short message that is sent to every active player as a notification.
 *   ONLY THE CREATOR can: make a player an ORGANISER (or back to a player), and create a JOIN CODE (shown ONCE: share it with the people you want to let in; the server stores
 *   only a hash) or switch the code off.
 *
 * CONNECTS TO: lib/endpoints.ts (huntsApi members / invite / approve / remove / role / join code / announce), components/ui.tsx.
 *
 * AI NOTE: Every action is checked again on the server. Never show the join code again after it was created.
 */
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { describeError } from "../../lib/api";
import { huntsApi, type HuntSummary } from "../../lib/endpoints";
import { useAsync } from "../../lib/hooks";
import { Avatar, Notice, Spinner } from "../ui";
import "../../styles/hunts.css";

export default function MembersPanel({ hunt, onChanged }: { hunt: HuntSummary; onChanged: () => void }) {
  const isManager = hunt.me.isManager;
  const isOwner = hunt.me.isOwner;
  const members = useAsync(() => huntsApi.members(hunt.id), [hunt.id]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [username, setUsername] = useState("");
  const [announce, setAnnounce] = useState("");
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<unknown>, success?: string) {
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      await action();
      if (success) setMessage(success);
      members.reload();
      onChanged();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = username.trim().replace(/^@/, "");
    if (!name) return;
    await run(() => huntsApi.invite(hunt.id, name), `Invitation sent to @${name}.`);
    setUsername("");
  }

  async function sendAnnouncement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = announce.trim();
    if (!body) return;
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      const result = await huntsApi.announce(hunt.id, body);
      setMessage(`Announcement sent to ${result.notified} player${result.notified === 1 ? "" : "s"}.`);
      setAnnounce("");
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function makeCode() {
    setError(null);
    setBusy(true);
    try {
      setCode((await huntsApi.createJoinCode(hunt.id)).code);
      onChanged();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  const roleLabel = (role: string): string => (role === "owner" ? "Creator" : role === "organizer" ? "Organiser" : "Player");

  return (
    <div className="stack">
      {message ? <Notice kind="ok">{message}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}

      <div className="card">
        {members.loading && !members.data ? <Spinner label="Loading players..." /> : null}
        {members.data?.items.map((m) => (
          <div className="member-row" key={m.id}>
            <Avatar person={m} size={40} />
            <div style={{ flex: 1, minWidth: 160 }}>
              <Link to={`/u/${m.username}`}>
                <strong>{m.displayName}</strong>
              </Link>
              <div className="muted small">
                @{m.username} · {roleLabel(m.role)}
                {m.status !== "active" ? ` · ${m.status}` : ""} · {m.points} pts
              </div>
            </div>
            {isManager && m.role !== "owner" ? (
              <div className="row">
                {m.status === "requested" ? (
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run(() => huntsApi.approveMember(hunt.id, m.id), `${m.displayName} was approved.`)}>
                    Approve
                  </button>
                ) : null}
                {isOwner && m.status === "active" ? (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy}
                    onClick={() => void run(() => huntsApi.setMemberRole(hunt.id, m.id, m.role === "organizer" ? "player" : "organizer"))}
                  >
                    {m.role === "organizer" ? "Make player" : "Make organiser"}
                  </button>
                ) : null}
                {m.role === "player" || isOwner ? (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm(`Remove ${m.displayName} from this hunt?`)) void run(() => huntsApi.removeMember(hunt.id, m.id));
                    }}
                  >
                    Remove
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ))}
        {members.data && members.data.items.length === 0 ? <p className="muted">No players yet.</p> : null}
      </div>

      {isManager ? (
        <>
          <form className="card stack" onSubmit={(e) => void invite(e)}>
            <strong>Invite someone</strong>
            <div className="row">
              <input type="text" className="grow" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="Their username" aria-label="Username to invite" />
              <button type="submit" className="btn btn-primary" disabled={busy || !username.trim()}>
                Invite
              </button>
            </div>
          </form>

          <form className="card stack" onSubmit={(e) => void sendAnnouncement(e)}>
            <strong>Announce to all players</strong>
            <div className="row">
              <input type="text" className="grow" maxLength={300} value={announce} onChange={(e) => setAnnounce(e.target.value)} placeholder="For example: The hunt starts at 10:00 sharp!" aria-label="Announcement" />
              <button type="submit" className="btn btn-secondary" disabled={busy || !announce.trim()}>
                Send
              </button>
            </div>
          </form>
        </>
      ) : null}

      {isOwner ? (
        <div className="card stack">
          <strong>Join code</strong>
          <p className="muted small" style={{ margin: 0 }}>
            A code lets people in without an invitation. It is shown only when you create it. {hunt.joinCodeSet ? "A code is currently active." : "No code is active."}
          </p>
          {code ? (
            <Notice kind="ok">
              <div className="stack">
                <span>Your new join code (shown only now):</span>
                <div className="code-box">{code}</div>
                <button type="button" className="btn btn-secondary" onClick={() => void navigator.clipboard.writeText(code)}>
                  Copy code
                </button>
              </div>
            </Notice>
          ) : null}
          <div className="row">
            <button type="button" className="btn btn-secondary" onClick={() => void makeCode()} disabled={busy}>
              {hunt.joinCodeSet ? "Create a new code" : "Create a join code"}
            </button>
            {hunt.joinCodeSet ? (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={() => {
                  setCode(null);
                  void run(() => huntsApi.deleteJoinCode(hunt.id), "The join code was switched off.");
                }}
              >
                Switch the code off
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

// File: web/src/components/hunts/MembersPanel.tsx
// End of file