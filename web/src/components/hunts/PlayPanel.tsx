/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/hunts/PlayPanel.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The "Play" tab of a treasure hunt: the player's progress, the clues they have unlocked, the "warmer / colder" hint and the GPS-verified "I found it!" flow.
 *
 * DETAILED EXPLANATION:
 *   - PROGRESS: a bar and the numbers "found / total" and points. Finishing every checkpoint shows a celebration.
 *   - CLUES: unlocked checkpoints show their title, clue, points, whether a secret code or a photo is needed, and whether they are already found. In "one at a time"
 *     hunts the next checkpoints appear locked until the earlier ones are found. The server never sends a checkpoint's location, only its clue.
 *   - HINT ("How close am I?"): reads the GPS once and shows a band: cold, cool, warm, hot or burning, with a short message. It never reveals the location.
 *   - FOUND ("I found it!"): reads the GPS and sends it with the secret code (if needed) and the proof photo (if needed). The SERVER decides: your GPS accuracy must be good
 *     enough, you must be inside the checkpoint's circle, the code must be right and you must not have "teleported" since your last find. Every refusal is explained in
 *     plain words, and a "too far" answer includes a hint band. A correct find awards the checkpoint's points.
 *   - Only a RUNNING hunt can be played. The creator of a hunt cannot play it. Hunts that are drafts or ended show the clues in read-only mode.
 *
 * CONNECTS TO: lib/endpoints.ts (huntsApi.play / hint / found, uploadCheckpointPhoto), lib/hooks.ts (getBrowserPosition), components/ui.tsx.
 *
 * AI NOTE: Never ask the server for hints or finds automatically; only after the player presses a button (GPS privacy).
 */
import { useState, type FormEvent } from "react";
import { ApiError, describeError } from "../../lib/api";
import {
  huntsApi,
  uploadCheckpointPhoto,
  type DistanceBand,
  type FoundResult,
  type LockedCheckpoint,
  type UnlockedCheckpoint,
} from "../../lib/endpoints";
import { getBrowserPosition, useAsync } from "../../lib/hooks";
import { Modal, Notice, Spinner } from "../ui";
import "../../styles/hunts.css";

const BAND_EMOJI: Record<DistanceBand["band"], string> = { burning: "🔥", hot: "♨️", warm: "🌤️", cool: "❄️", cold: "🧊" };

function isLocked(cp: UnlockedCheckpoint | LockedCheckpoint): cp is LockedCheckpoint {
  return "locked" in cp;
}

function FoundDialog({ huntId, cp, onClose, onDone }: { huntId: string; cp: UnlockedCheckpoint; onClose: () => void; onDone: () => void }) {
  const [code, setCode] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [near, setNear] = useState<DistanceBand | null>(null);
  const [result, setResult] = useState<FoundResult | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNear(null);
    setBusy(true);
    try {
      if (cp.requiresPhoto && !file) throw new Error("This checkpoint needs a photo as proof.");
      if (cp.needsCode && !code.trim()) throw new Error("Enter the secret code you found.");
      const pos = await getBrowserPosition();
      const photoPublicId = cp.requiresPhoto && file ? await uploadCheckpointPhoto(file) : undefined;
      setResult(
        await huntsApi.found(huntId, cp.id, {
          location: { lat: pos.lat, lng: pos.lng, accuracy: pos.accuracy },
          ...(cp.needsCode ? { code: code.trim() } : {}),
          ...(photoPublicId ? { photoPublicId } : {}),
        }),
      );
    } catch (err) {
      if (err instanceof ApiError && err.code === "too_far") {
        const hint = (err.details as { hint?: DistanceBand } | undefined)?.hint;
        if (hint) setNear(hint);
      }
      setError(err instanceof ApiError ? describeError(err) : err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open title={`Found: ${cp.title}`} onClose={onClose}>
      {result ? (
        <div className="stack">
          <Notice kind="ok">
            🎉 Correct! +{result.pointsAwarded} points. You have found {result.foundCount} of {result.total} and have {result.totalPoints} points.
            {result.completed ? " You completed the whole hunt!" : ""}
          </Notice>
          <button type="button" className="btn btn-primary" onClick={onDone}>
            {result.completed ? "See the results" : "Next clue"}
          </button>
        </div>
      ) : (
        <form className="stack" onSubmit={submit} noValidate>
          <p className="muted">Stand at the spot and press the button. Your location is checked by the server (you must be within about {cp.radiusM} m).</p>
          {error ? <Notice kind="error">{error}</Notice> : null}
          {near ? (
            <div className={`hint-band hint-${near.band}`}>
              {BAND_EMOJI[near.band]} {near.message}
            </div>
          ) : null}
          {cp.needsCode ? (
            <div className="field">
              <label htmlFor="found-code">Secret code</label>
              <input id="found-code" type="text" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} />
            </div>
          ) : null}
          {cp.requiresPhoto ? (
            <div className="field">
              <label htmlFor="found-photo">Photo as proof</label>
              <input id="found-photo" type="file" accept="image/*" capture="environment" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </div>
          ) : null}
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Checking your location..." : "📍 I found it!"}
          </button>
        </form>
      )}
    </Modal>
  );
}

export default function PlayPanel({ huntId, huntStatus, isOwner }: { huntId: string; huntStatus: string; isOwner: boolean }) {
  const play = useAsync(() => huntsApi.play(huntId), [huntId]);
  const [hints, setHints] = useState<Record<string, DistanceBand>>({});
  const [busyHint, setBusyHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [finding, setFinding] = useState<UnlockedCheckpoint | null>(null);

  async function askHint(cp: UnlockedCheckpoint) {
    setError(null);
    setBusyHint(cp.id);
    try {
      const pos = await getBrowserPosition();
      const band = await huntsApi.hint(huntId, cp.id, { lat: pos.lat, lng: pos.lng });
      setHints((previous) => ({ ...previous, [cp.id]: band }));
    } catch (err) {
      setError(err instanceof ApiError ? describeError(err) : err instanceof Error ? err.message : "Could not get a hint.");
    } finally {
      setBusyHint(null);
    }
  }

  if (play.loading && !play.data) return <Spinner label="Loading your clues..." />;
  if (play.error || !play.data) return <Notice kind="error">{play.error ?? "The hunt could not be loaded."}</Notice>;

  const { progress, checkpoints } = play.data;
  const percent = progress.total > 0 ? Math.round((progress.found / progress.total) * 100) : 0;
  const running = huntStatus === "active" && !isOwner;

  return (
    <div className="stack">
      {isOwner ? <Notice kind="info">As the creator you cannot play your own hunt. Share it so others can.</Notice> : null}
      {huntStatus === "draft" ? <Notice kind="info">This hunt has not started yet.</Notice> : null}
      {huntStatus === "ended" ? <Notice kind="info">This hunt has ended. Here are your results.</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
      {progress.completed ? <Notice kind="ok">🏆 You found every checkpoint! Total: {progress.points} points.</Notice> : null}

      <div className="card stack">
        <div className="spread">
          <strong>
            {progress.found} of {progress.total} found
          </strong>
          <span className="muted">{progress.points} points</span>
        </div>
        <div className="progress" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${percent}%` }} />
        </div>
      </div>

      {checkpoints.map((cp) =>
        isLocked(cp) ? (
          <div className="card cp-card locked" key={`locked-${cp.order}`}>
            <div className="cp-head">
              <span className="cp-order">{cp.order}</span>
              <strong>🔒 Locked</strong>
            </div>
            <span className="muted small">Find the earlier checkpoints to unlock this clue.</span>
          </div>
        ) : (
          <div className={`card cp-card${cp.found ? " found" : ""}`} key={cp.id}>
            <div className="cp-head">
              <span className="cp-order">{cp.order}</span>
              <strong style={{ flex: 1 }}>{cp.title}</strong>
              {cp.found ? <span className="badge">Found +{cp.pointsAwarded ?? cp.points}</span> : <span className="badge badge-neutral">{cp.points} pts</span>}
            </div>
            <p className="pre-wrap" style={{ margin: 0 }}>
              {cp.clue}
            </p>
            <div className="row small muted">
              {cp.needsCode ? <span>🔑 Secret code needed</span> : null}
              {cp.requiresPhoto ? <span>📸 Photo proof needed</span> : null}
              <span>Within about {cp.radiusM} m</span>
            </div>
            {hints[cp.id] ? (
              <div className={`hint-band hint-${hints[cp.id]!.band}`}>
                {BAND_EMOJI[hints[cp.id]!.band]} {hints[cp.id]!.message}
              </div>
            ) : null}
            {!cp.found && running ? (
              <div className="row">
                <button type="button" className="btn btn-secondary" onClick={() => void askHint(cp)} disabled={busyHint === cp.id}>
                  {busyHint === cp.id ? "Checking..." : "🌡️ How close am I?"}
                </button>
                <button type="button" className="btn btn-primary" onClick={() => setFinding(cp)}>
                  📍 I found it!
                </button>
              </div>
            ) : null}
          </div>
        ),
      )}

      {finding ? (
        <FoundDialog
          huntId={huntId}
          cp={finding}
          onClose={() => setFinding(null)}
          onDone={() => {
            setFinding(null);
            play.reload();
          }}
        />
      ) : null}
    </div>
  );
}

// File: web/src/components/hunts/PlayPanel.tsx
// End of file