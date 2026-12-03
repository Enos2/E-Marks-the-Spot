/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/hunts/HuntForm.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The form for the details of a treasure hunt. It is used to CREATE a hunt (pages/hunt-new.page.tsx) and to EDIT one (the edit window on the hunt page).
 *   The file also exports helpers that turn the form's values into what the server expects.
 *
 * DETAILED EXPLANATION:
 *   FIELDS: title, description, who can join (OPEN: listed for everyone / INVITE-ONLY: members only), how clues unlock (ONE AT A TIME in order, or ALL AT ONCE),
 *   optional start and end time, optional player limit, and an optional START AREA (a circle on a map that is shown publicly so people can find the hunt; it is
 *   NOT a checkpoint location).
 *   EDITING RULES: once a hunt has started (`locked`), only the title, description, end time and player limit can change, so nobody is surprised mid-game.
 *   A SAFETY NOTICE (from the server) reminds organisers not to place checkpoints on private land, in protected areas, near roads, cliffs or water.
 *   VALIDATION: title required; player limit a whole number from 2 to 10000; the end after the start; a chosen area needs a point on the map. The server
 *   checks everything again.
 *   EXPORTS: HuntFormValues, emptyHuntValues(), valuesFromHunt(), buildCreateHuntInput(), buildUpdateHuntInput().
 *
 * CONNECTS TO: components/MapView.tsx, lib/endpoints.ts (types), components/ui.tsx.
 *
 * AI NOTE: Dates in the form are the visitor's local time (datetime-local); they are converted to ISO (UTC) for the server.
 */
import { useState, type FormEvent } from "react";
import type { CreateHuntInput, HuntSummary, UpdateHuntInput } from "../../lib/endpoints";
import { NAIROBI, type LatLngLike } from "../../lib/geo";
import MapView from "../MapView";
import { Notice } from "../ui";
import "../../styles/hunts.css";

export interface HuntFormValues {
  title: string;
  description: string;
  visibility: "open" | "invite_only";
  revealMode: "sequential" | "free";
  startsAt: string;
  endsAt: string;
  maxPlayers: string;
  useArea: boolean;
  area: LatLngLike | null;
  areaRadiusM: number;
}

function toLocalInput(date: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}`;
}

const toIso = (value: string): string => new Date(value).toISOString();

export function emptyHuntValues(): HuntFormValues {
  return { title: "", description: "", visibility: "invite_only", revealMode: "sequential", startsAt: "", endsAt: "", maxPlayers: "", useArea: false, area: null, areaRadiusM: 2000 };
}

export function valuesFromHunt(h: HuntSummary): HuntFormValues {
  return {
    title: h.title,
    description: h.description ?? "",
    visibility: h.visibility,
    revealMode: h.revealMode,
    startsAt: h.startsAt ? toLocalInput(new Date(h.startsAt)) : "",
    endsAt: h.endsAt ? toLocalInput(new Date(h.endsAt)) : "",
    maxPlayers: h.maxPlayers ? String(h.maxPlayers) : "",
    useArea: h.areaHint !== null,
    area: h.areaHint ? { lat: h.areaHint.lat, lng: h.areaHint.lng } : null,
    areaRadiusM: h.areaHint?.radiusM ?? 2000,
  };
}

export function buildCreateHuntInput(v: HuntFormValues): CreateHuntInput {
  const max = v.maxPlayers.trim() ? Number(v.maxPlayers) : undefined;
  return {
    title: v.title.trim(),
    ...(v.description.trim() ? { description: v.description.trim() } : {}),
    visibility: v.visibility,
    revealMode: v.revealMode,
    ...(v.startsAt ? { startsAt: toIso(v.startsAt) } : {}),
    ...(v.endsAt ? { endsAt: toIso(v.endsAt) } : {}),
    ...(max ? { maxPlayers: max } : {}),
    ...(v.useArea && v.area ? { areaHint: { lat: v.area.lat, lng: v.area.lng, radiusM: v.areaRadiusM } } : {}),
  };
}

export function buildUpdateHuntInput(v: HuntFormValues, draft: boolean): UpdateHuntInput {
  const max = v.maxPlayers.trim() ? Number(v.maxPlayers) : null;
  const base: UpdateHuntInput = {
    title: v.title.trim(),
    description: v.description.trim() || null,
    endsAt: v.endsAt ? toIso(v.endsAt) : null,
    maxPlayers: max,
  };
  if (!draft) return base;
  return {
    ...base,
    visibility: v.visibility,
    revealMode: v.revealMode,
    startsAt: v.startsAt ? toIso(v.startsAt) : null,
    areaHint: v.useArea && v.area ? { lat: v.area.lat, lng: v.area.lng, radiusM: v.areaRadiusM } : null,
  };
}

interface HuntFormProps {
  initial: HuntFormValues;
  locked?: boolean;
  busy: boolean;
  error: string | null;
  submitLabel: string;
  safetyNotice?: string;
  onSubmit: (values: HuntFormValues) => void;
}

export default function HuntForm({ initial, locked = false, busy, error, submitLabel, safetyNotice, onSubmit }: HuntFormProps) {
  const [v, setV] = useState<HuntFormValues>(initial);
  const [problem, setProblem] = useState<string | null>(null);
  const set = <K extends keyof HuntFormValues>(key: K, value: HuntFormValues[K]) => setV((previous) => ({ ...previous, [key]: value }));

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProblem(null);
    if (!v.title.trim()) return setProblem("Give the hunt a title.");
    const max = v.maxPlayers.trim() ? Number(v.maxPlayers) : null;
    if (max !== null && (!Number.isInteger(max) || max < 2 || max > 10_000)) return setProblem("The player limit must be a whole number from 2 to 10000.");
    if (v.startsAt && v.endsAt && new Date(v.endsAt) <= new Date(v.startsAt)) return setProblem("The end must be after the start.");
    if (!locked && v.useArea && !v.area) return setProblem("Click the map to set the hunt area, or turn the area off.");
    onSubmit(v);
  }

  return (
    <form className="stack" onSubmit={handleSubmit} noValidate>
      {safetyNotice ? <Notice kind="warn">{safetyNotice}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
      {problem ? <Notice kind="warn">{problem}</Notice> : null}
      {locked ? <Notice kind="info">This hunt has started. You can only change its title, description, end time and player limit.</Notice> : null}

      <div className="field">
        <label htmlFor="hunt-title">Title</label>
        <input id="hunt-title" type="text" maxLength={120} value={v.title} onChange={(e) => set("title", e.target.value)} required />
      </div>
      <div className="field">
        <label htmlFor="hunt-description">Description</label>
        <textarea id="hunt-description" rows={4} maxLength={2000} value={v.description} onChange={(e) => set("description", e.target.value)} />
      </div>

      <div className="stack" role="radiogroup" aria-label="Who can join">
        <strong>Who can join?</strong>
        <label className="checkbox-row">
          <input type="radio" name="hunt-visibility" disabled={locked} checked={v.visibility === "open"} onChange={() => set("visibility", "open")} />
          <span>
            <strong>Open</strong>
            <br />
            <span className="muted small">Listed for everyone to discover and join.</span>
          </span>
        </label>
        <label className="checkbox-row">
          <input type="radio" name="hunt-visibility" disabled={locked} checked={v.visibility === "invite_only"} onChange={() => set("visibility", "invite_only")} />
          <span>
            <strong>Invite only</strong>
            <br />
            <span className="muted small">Only people you invite, or who have your join code, can play.</span>
          </span>
        </label>
      </div>

      <div className="stack" role="radiogroup" aria-label="How clues unlock">
        <strong>How do clues unlock?</strong>
        <label className="checkbox-row">
          <input type="radio" name="hunt-reveal" disabled={locked} checked={v.revealMode === "sequential"} onChange={() => set("revealMode", "sequential")} />
          <span>
            <strong>One at a time</strong>
            <br />
            <span className="muted small">Players must find each checkpoint in order.</span>
          </span>
        </label>
        <label className="checkbox-row">
          <input type="radio" name="hunt-reveal" disabled={locked} checked={v.revealMode === "free"} onChange={() => set("revealMode", "free")} />
          <span>
            <strong>All at once</strong>
            <br />
            <span className="muted small">Players see every clue and find them in any order.</span>
          </span>
        </label>
      </div>

      <div className="row">
        <div className="field grow">
          <label htmlFor="hunt-start">Starts (optional)</label>
          <input id="hunt-start" type="datetime-local" disabled={locked} value={v.startsAt} onChange={(e) => set("startsAt", e.target.value)} />
        </div>
        <div className="field grow">
          <label htmlFor="hunt-end">Ends (optional)</label>
          <input id="hunt-end" type="datetime-local" value={v.endsAt} onChange={(e) => set("endsAt", e.target.value)} />
        </div>
        <div className="field grow">
          <label htmlFor="hunt-max">Player limit (optional)</label>
          <input id="hunt-max" type="number" min={2} max={10000} value={v.maxPlayers} onChange={(e) => set("maxPlayers", e.target.value)} />
        </div>
      </div>

      <div className="stack">
        <label className="checkbox-row">
          <input type="checkbox" disabled={locked} checked={v.useArea} onChange={(e) => set("useArea", e.target.checked)} />
          <span>
            <strong>Show the general area of the hunt</strong>
            <br />
            <span className="muted small">A public circle on the map so people can find hunts near them. It is not a checkpoint.</span>
          </span>
        </label>
        {v.useArea ? (
          <>
            <MapView
              height={260}
              zoom={v.area ? 12 : 10}
              center={v.area ?? NAIROBI}
              picker={{ value: v.area, onChange: (p) => set("area", { lat: p.lat, lng: p.lng }) }}
              circle={v.area ? { lat: v.area.lat, lng: v.area.lng, radiusM: v.areaRadiusM } : null}
            />
            <div className="field">
              <label htmlFor="hunt-radius">Area size</label>
              <select id="hunt-radius" disabled={locked} value={v.areaRadiusM} onChange={(e) => set("areaRadiusM", Number(e.target.value))}>
                {[500, 1000, 2000, 5000, 10_000, 25_000].map((m) => (
                  <option key={m} value={m}>
                    {m >= 1000 ? `${m / 1000} km` : `${m} m`} radius
                  </option>
                ))}
              </select>
            </div>
          </>
        ) : null}
      </div>

      <button type="submit" className="btn btn-primary" disabled={busy}>
        {busy ? "Saving..." : submitLabel}
      </button>
    </form>
  );
}

// File: web/src/components/hunts/HuntForm.tsx
// End of file