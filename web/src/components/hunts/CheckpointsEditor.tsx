/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/hunts/CheckpointsEditor.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The "Checkpoints" tab for the creator and organisers of a hunt: see all checkpoints on a map and in a list, and (for the creator, while the hunt is still a draft) add,
 *   edit, reorder and delete them, with AI help for clue ideas.
 *
 * DETAILED EXPLANATION:
 *   - LIST + MAP: every checkpoint with its number, title, clue, radius, points and flags (secret code, photo proof). The map shows the pins. Organisers can look; only the
 *     CREATOR can change things, and only while the hunt has not started (changing a live hunt would be unfair to players).
 *   - ADD / EDIT: title, clue (the riddle players see), the exact spot (click the map or drag the pin), the circle radius players must be inside (5 to 500 m), points,
 *     an optional SECRET CODE (a word or number players must find at the spot; stored hashed, never shown again; edit: leave blank to keep it, or tick "remove") and
 *     "Requires a photo as proof".
 *   - ORDER: "Move up / down" changes the order (it matters in "one at a time" hunts).
 *   - AI CLUE IDEAS: choose a difficulty and the AI suggests 5 riddle-style clues and what kind of REAL, safe, legal place could fit. Click one to start a new checkpoint
 *     with the title and clue filled in; you still choose the real spot. The AI never knows the real area and never receives coordinates.
 *   - SAFETY: a reminder not to use private land, protected areas, roads, cliffs or water.
 *
 * CONNECTS TO: lib/endpoints.ts (huntsApi checkpoint calls, aiApi.huntIdeas), components/MapView.tsx, components/ui.tsx.
 *
 * AI NOTE: Checkpoint coordinates are visible only here (to managers). Never show them to players.
 */
import { useState, type FormEvent } from "react";
import { describeError } from "../../lib/api";
import { aiApi, huntsApi, type CheckpointAdmin, type HuntSummary } from "../../lib/endpoints";
import { NAIROBI, type LatLngLike } from "../../lib/geo";
import { useAsync } from "../../lib/hooks";
import MapView, { type MapPinData } from "../MapView";
import { EmptyState, Modal, Notice, Spinner } from "../ui";
import "../../styles/hunts.css";

interface Idea {
  title: string;
  clue: string;
  tip: string;
}

function CheckpointForm({
  hunt,
  existing,
  prefill,
  tip,
  startAt,
  onSaved,
  onCancel,
}: {
  hunt: HuntSummary;
  existing: CheckpointAdmin | null;
  prefill: { title: string; clue: string } | null;
  tip: string | null;
  startAt: LatLngLike;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(existing?.title ?? prefill?.title ?? "");
  const [clue, setClue] = useState(existing?.clue ?? prefill?.clue ?? "");
  const [location, setLocation] = useState<LatLngLike | null>(existing ? existing.location : null);
  const [radiusM, setRadiusM] = useState(existing?.radiusM ?? 30);
  const [points, setPoints] = useState(existing?.points ?? 10);
  const [secret, setSecret] = useState("");
  const [removeCode, setRemoveCode] = useState(false);
  const [photo, setPhoto] = useState(existing?.requiresPhoto ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!title.trim()) return setError("Give the checkpoint a title.");
    if (!clue.trim()) return setError("Write the clue players will see.");
    if (!location) return setError("Click the map to place the checkpoint.");
    if (!Number.isInteger(radiusM) || radiusM < 5 || radiusM > 500) return setError("The radius must be a whole number from 5 to 500 metres.");
    if (!Number.isInteger(points) || points < 0 || points > 1000) return setError("Points must be a whole number from 0 to 1000.");
    setBusy(true);
    try {
      const base = { title: title.trim(), clue: clue.trim(), location: { lat: location.lat, lng: location.lng }, radiusM, points, requiresPhoto: photo };
      if (existing) {
        await huntsApi.updateCheckpoint(hunt.id, existing.id, { ...base, ...(removeCode ? { secretCode: null } : secret.trim() ? { secretCode: secret.trim() } : {}) });
      } else {
        await huntsApi.addCheckpoint(hunt.id, { ...base, ...(secret.trim() ? { secretCode: secret.trim() } : {}) });
      }
      onSaved();
    } catch (err) {
      setError(describeError(err));
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={submit} noValidate>
      {error ? <Notice kind="error">{error}</Notice> : null}
      {tip ? <Notice kind="info">Idea: {tip}</Notice> : null}
      <div className="field">
        <label htmlFor="cp-title">Title</label>
        <input id="cp-title" type="text" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} required />
      </div>
      <div className="field">
        <label htmlFor="cp-clue">Clue (what players read)</label>
        <textarea id="cp-clue" rows={3} maxLength={1000} value={clue} onChange={(e) => setClue(e.target.value)} required />
      </div>
      <div className="stack">
        <strong>Where is it?</strong>
        <MapView height={260} zoom={location ? 16 : 13} center={location ?? startAt} picker={{ value: location, onChange: (p) => setLocation({ lat: p.lat, lng: p.lng }) }} circle={location ? { lat: location.lat, lng: location.lng, radiusM } : null} />
        <span className="muted small">Choose a safe, legal public place. Never private land, protected areas, roads, cliffs or water.</span>
      </div>
      <div className="row">
        <div className="field grow">
          <label htmlFor="cp-radius">Radius (metres)</label>
          <input id="cp-radius" type="number" min={5} max={500} value={radiusM} onChange={(e) => setRadiusM(Number(e.target.value))} />
        </div>
        <div className="field grow">
          <label htmlFor="cp-points">Points</label>
          <input id="cp-points" type="number" min={0} max={1000} value={points} onChange={(e) => setPoints(Number(e.target.value))} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="cp-secret">Secret code (optional)</label>
        <input id="cp-secret" type="text" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={existing?.hasSecretCode ? "Leave blank to keep the current code" : "A word or number players find at the spot"} />
        {existing?.hasSecretCode ? (
          <label className="checkbox-row">
            <input type="checkbox" checked={removeCode} onChange={(e) => setRemoveCode(e.target.checked)} />
            <span className="small">Remove the secret code</span>
          </label>
        ) : null}
      </div>
      <label className="checkbox-row">
        <input type="checkbox" checked={photo} onChange={(e) => setPhoto(e.target.checked)} />
        <span>Players must upload a photo as proof</span>
      </label>
      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Saving..." : existing ? "Save checkpoint" : "Add checkpoint"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export default function CheckpointsEditor({ hunt, canEdit, onChanged }: { hunt: HuntSummary; canEdit: boolean; onChanged: () => void }) {
  const list = useAsync(() => huntsApi.checkpoints(hunt.id), [hunt.id]);
  const [editing, setEditing] = useState<CheckpointAdmin | "new" | null>(null);
  const [prefill, setPrefill] = useState<{ title: string; clue: string } | null>(null);
  const [tip, setTip] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [difficulty, setDifficulty] = useState<"easy" | "medium" | "hard">("easy");
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [ideasBusy, setIdeasBusy] = useState(false);
  const [ideasError, setIdeasError] = useState<string | null>(null);

  const items = list.data?.items ?? [];
  const startAt: LatLngLike = items[items.length - 1]?.location ?? (hunt.areaHint ? { lat: hunt.areaHint.lat, lng: hunt.areaHint.lng } : NAIROBI);
  const pins: MapPinData[] = items.map((c) => ({ id: c.id, lat: c.location.lat, lng: c.location.lng, title: `${c.order}. ${c.title}`, subtitle: `${c.points} points`, emoji: "📍" }));

  function done() {
    setEditing(null);
    setPrefill(null);
    setTip(null);
    list.reload();
    onChanged();
  }

  async function remove(cp: CheckpointAdmin) {
    if (!window.confirm(`Delete checkpoint "${cp.title}"?`)) return;
    try {
      await huntsApi.deleteCheckpoint(hunt.id, cp.id);
      done();
    } catch (err) {
      setError(describeError(err));
    }
  }

  async function move(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= items.length) return;
    const order = items.map((c) => c.id);
    const a = order[index]!;
    order[index] = order[target]!;
    order[target] = a;
    try {
      await huntsApi.reorderCheckpoints(hunt.id, order);
      list.reload();
    } catch (err) {
      setError(describeError(err));
    }
  }

  async function getIdeas() {
    setIdeasBusy(true);
    setIdeasError(null);
    try {
      const result = await aiApi.huntIdeas({
        theme: hunt.title,
        ...(hunt.description ? { areaDescription: hunt.description.slice(0, 250) } : {}),
        count: 5,
        difficulty,
      });
      setIdeas(result.ideas);
    } catch (err) {
      setIdeasError(describeError(err));
    } finally {
      setIdeasBusy(false);
    }
  }

  if (list.loading && !list.data) return <Spinner label="Loading checkpoints..." />;

  return (
    <div className="stack">
      {error ? <Notice kind="error">{error}</Notice> : null}
      {list.error ? <Notice kind="error">{list.error}</Notice> : null}
      {!canEdit ? <Notice kind="info">Checkpoints can only be changed by the creator, before the hunt starts.</Notice> : null}

      <MapView height={300} pins={pins} fit={pins.length > 0} center={startAt} zoom={13} />

      {items.length === 0 ? (
        <EmptyState icon="📍" title="No checkpoints yet">
          A hunt needs at least one checkpoint before it can start.
        </EmptyState>
      ) : null}

      {items.map((cp, index) => (
        <div className="card cp-card" key={cp.id}>
          <div className="cp-head">
            <span className="cp-order">{cp.order}</span>
            <strong style={{ flex: 1 }}>{cp.title}</strong>
            <span className="badge badge-neutral">{cp.points} pts</span>
          </div>
          <p className="pre-wrap" style={{ margin: 0 }}>
            {cp.clue}
          </p>
          <div className="row small muted">
            <span>Radius {cp.radiusM} m</span>
            {cp.hasSecretCode ? <span>🔑 Secret code</span> : null}
            {cp.requiresPhoto ? <span>📸 Photo proof</span> : null}
          </div>
          {canEdit ? (
            <div className="row">
              <button type="button" className="btn btn-secondary" onClick={() => setEditing(cp)}>
                Edit
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => void move(index, -1)} disabled={index === 0} aria-label="Move up">
                ↑
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => void move(index, 1)} disabled={index === items.length - 1} aria-label="Move down">
                ↓
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => void remove(cp)}>
                Delete
              </button>
            </div>
          ) : null}
        </div>
      ))}

      {canEdit ? (
        <>
          <div className="row">
            <button type="button" className="btn btn-primary" onClick={() => setEditing("new")} disabled={items.length >= 50}>
              ＋ Add a checkpoint
            </button>
          </div>

          <div className="card stack">
            <strong>✨ Need clue ideas?</strong>
            <p className="muted small" style={{ margin: 0 }}>
              The AI suggests riddle-style clues and what kind of safe, public place could fit. It does not know your area: you choose the real spot.
            </p>
            {ideasError ? <Notice kind="info">{ideasError}</Notice> : null}
            <div className="row">
              <div className="field">
                <label htmlFor="idea-difficulty">Difficulty</label>
                <select id="idea-difficulty" value={difficulty} onChange={(e) => setDifficulty(e.target.value as typeof difficulty)}>
                  <option value="easy">Easy</option>
                  <option value="medium">Medium</option>
                  <option value="hard">Hard</option>
                </select>
              </div>
              <button type="button" className="btn btn-secondary" onClick={() => void getIdeas()} disabled={ideasBusy}>
                {ideasBusy ? "Thinking..." : "Get 5 ideas"}
              </button>
            </div>
            {ideas.map((idea) => (
              <button
                type="button"
                className="card ai-suggestion"
                key={idea.title + idea.clue}
                onClick={() => {
                  setPrefill({ title: idea.title, clue: idea.clue });
                  setTip(idea.tip);
                  setEditing("new");
                }}
              >
                <strong>{idea.title}</strong>
                <div className="pre-wrap">{idea.clue}</div>
                <span className="muted small">{idea.tip}</span>
              </button>
            ))}
          </div>
        </>
      ) : null}

      <Modal
        open={editing !== null}
        title={editing === "new" ? "New checkpoint" : "Edit checkpoint"}
        onClose={() => {
          setEditing(null);
          setPrefill(null);
          setTip(null);
        }}
        wide
      >
        {editing !== null ? (
          <CheckpointForm
            key={editing === "new" ? `new-${prefill?.title ?? ""}` : editing.id}
            hunt={hunt}
            existing={editing === "new" ? null : editing}
            prefill={prefill}
            tip={tip}
            startAt={startAt}
            onSaved={done}
            onCancel={() => {
              setEditing(null);
              setPrefill(null);
              setTip(null);
            }}
          />
        ) : null}
      </Modal>
    </div>
  );
}

// File: web/src/components/hunts/CheckpointsEditor.tsx
// End of file