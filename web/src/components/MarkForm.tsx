/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/MarkForm.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The form for describing a mark. It is used to CREATE a mark (pages/marks-new.page.tsx) and to EDIT one (the edit window on the mark page).
 *   The file also exports the helper functions that turn form values into what the server expects.
 *
 * DETAILED EXPLANATION:
 *   FIELDS: where (a map you click or a pin you drag, or "Use my current location"), title, description, place name, category, how you travelled,
 *   who can see it (only me / friends / everyone), "hide exact location", "share my footstep trail" (only when a trail exists), tags and the date
 *   and time of the visit. Anything extra a page wants (photo picker, trail recorder) is passed as `children` and shown just above the button.
 *   PRIVACY WORDING: marks are private by default. "Hide exact location" explains what it does: other people only see an approximate area (about
 *   150 to 400 metres off), and the mark never appears in other people's "nearby" or map results.
 *   AI HELP: "Suggest a description" sends only the text typed in the form (title, notes, place, category, travel mode) to the AI helper and offers
 *   three description ideas and tags to click. If the AI is off or the daily limit is used, the form simply shows the message and keeps working.
 *   VALIDATION: a title and a location are required, the date must be valid and not in the future. The server checks everything again.
 *   EXPORTS: MarkFormValues, emptyValues(), valuesFromMark(), buildCreateInput(), buildUpdateInput(), parseTags().
 *
 * CONNECTS TO: components/MapView.tsx, lib/endpoints.ts (types, aiApi), lib/hooks.ts (getBrowserPosition), lib/format.ts, components/ui.tsx.
 *
 * AI NOTE: Never send coordinates to the AI. Keep the tag rules (lowercase letters, numbers, - and _, max 30 characters, max 10 tags) in sync with the server.
 */
import { useState, type FormEvent, type ReactNode } from "react";
import { describeError } from "../lib/api";
import {
  aiApi,
  type Category,
  type Coordinate,
  type CreateMarkInput,
  type PublicMark,
  type TrailPoint,
  type TransportMode,
  type UpdateMarkInput,
  type Visibility,
} from "../lib/endpoints";
import { CATEGORY_LABEL, TRANSPORT_LABEL, VISIBILITY_LABEL, categoryEmoji, transportEmoji } from "../lib/format";
import { NAIROBI } from "../lib/geo";
import { getBrowserPosition } from "../lib/hooks";
import MapView from "./MapView";
import { Notice } from "./ui";

export interface MarkFormValues {
  title: string;
  description: string;
  placeName: string;
  category: Category;
  transportMode: TransportMode | "";
  visibility: Visibility;
  hideExactLocation: boolean;
  shareTrail: boolean;
  /** Value of an <input type="datetime-local">, in the visitor's own time zone. */
  visitedAt: string;
  /** Comma-separated tags as typed. */
  tags: string;
  location: Coordinate | null;
}

const CATEGORIES = Object.keys(CATEGORY_LABEL) as Category[];
const TRANSPORTS = Object.keys(TRANSPORT_LABEL) as TransportMode[];
const VISIBILITIES: Visibility[] = ["private", "friends", "public"];
const VISIBILITY_TEXT: Record<Visibility, string> = {
  private: "Only you can see this mark.",
  friends: "Only your friends (people you follow who follow you back).",
  public: "Anyone can see it, including people without an account.",
};

function toLocalInput(date: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}`;
}

export function emptyValues(visibility: Visibility = "private"): MarkFormValues {
  return {
    title: "",
    description: "",
    placeName: "",
    category: "general",
    transportMode: "",
    visibility,
    hideExactLocation: false,
    shareTrail: false,
    visitedAt: toLocalInput(new Date()),
    tags: "",
    location: null,
  };
}

export function valuesFromMark(mark: PublicMark): MarkFormValues {
  return {
    title: mark.title,
    description: mark.description ?? "",
    placeName: mark.placeName ?? "",
    category: mark.category,
    transportMode: mark.transportMode ?? "",
    visibility: mark.visibility,
    hideExactLocation: mark.hideExactLocation,
    shareTrail: mark.trail.shared,
    visitedAt: toLocalInput(new Date(mark.visitedAt)),
    tags: mark.tags.join(", "),
    location: { lat: mark.location.lat, lng: mark.location.lng, ...(mark.accuracyM !== null ? { accuracy: mark.accuracyM } : {}) },
  };
}

export function parseTags(text: string): string[] {
  const seen = new Set<string>();
  for (const raw of text.split(/[,\s]+/)) {
    const tag = raw.replace(/^#/, "").trim().toLowerCase();
    if (tag.length > 0 && tag.length <= 30 && /^[a-z0-9][a-z0-9_-]*$/.test(tag)) seen.add(tag);
  }
  return [...seen].slice(0, 10);
}

export function buildCreateInput(v: MarkFormValues, trail?: TrailPoint[]): CreateMarkInput {
  const hasTrail = Boolean(trail && trail.length >= 2);
  return {
    title: v.title.trim(),
    ...(v.description.trim() ? { description: v.description.trim() } : {}),
    location: v.location!,
    ...(v.placeName.trim() ? { placeName: v.placeName.trim() } : {}),
    category: v.category,
    ...(v.transportMode ? { transportMode: v.transportMode } : {}),
    visibility: v.visibility,
    hideExactLocation: v.hideExactLocation,
    shareTrail: v.shareTrail && hasTrail,
    visitedAt: new Date(v.visitedAt).toISOString(),
    tags: parseTags(v.tags),
    ...(hasTrail ? { trail: { points: trail! } } : {}),
  };
}

export function buildUpdateInput(v: MarkFormValues): UpdateMarkInput {
  return {
    title: v.title.trim(),
    description: v.description.trim() || null,
    ...(v.location ? { location: v.location } : {}),
    placeName: v.placeName.trim() || null,
    category: v.category,
    transportMode: v.transportMode || null,
    visibility: v.visibility,
    hideExactLocation: v.hideExactLocation,
    shareTrail: v.shareTrail,
    visitedAt: new Date(v.visitedAt).toISOString(),
    tags: parseTags(v.tags),
  };
}

interface MarkFormProps {
  initial: MarkFormValues;
  busy: boolean;
  error: string | null;
  submitLabel: string;
  onSubmit: (values: MarkFormValues) => void;
  /** Show the "share my footstep trail" checkbox (only when a trail exists). */
  trailAvailable?: boolean;
  children?: ReactNode;
}

export default function MarkForm({ initial, busy, error, submitLabel, onSubmit, trailAvailable = false, children }: MarkFormProps) {
  const [values, setValues] = useState<MarkFormValues>(initial);
  const [problem, setProblem] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [focus, setFocus] = useState<{ lat: number; lng: number; nonce: number } | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [ai, setAi] = useState<{ descriptions: string[]; tags: string[] } | null>(null);

  const set = <K extends keyof MarkFormValues>(key: K, value: MarkFormValues[K]) => setValues((previous) => ({ ...previous, [key]: value }));

  async function useMyLocation() {
    setProblem(null);
    setLocating(true);
    try {
      const pos = await getBrowserPosition();
      set("location", { lat: pos.lat, lng: pos.lng, accuracy: pos.accuracy });
      setFocus({ lat: pos.lat, lng: pos.lng, nonce: Date.now() });
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "Could not read your location.");
    } finally {
      setLocating(false);
    }
  }

  async function suggest() {
    setAiError(null);
    setAiBusy(true);
    try {
      setAi(
        await aiApi.caption({
          ...(values.title.trim() ? { title: values.title.trim() } : {}),
          ...(values.description.trim() ? { notes: values.description.trim() } : {}),
          ...(values.placeName.trim() ? { placeName: values.placeName.trim() } : {}),
          category: values.category,
          ...(values.transportMode ? { transportMode: values.transportMode } : {}),
        }),
      );
    } catch (err) {
      setAiError(describeError(err));
    } finally {
      setAiBusy(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProblem(null);
    if (!values.title.trim()) return setProblem("Give the mark a title.");
    if (!values.location) return setProblem("Choose where this spot is: click the map or use your current location.");
    const visited = new Date(values.visitedAt);
    if (Number.isNaN(visited.getTime())) return setProblem("Enter a valid date and time for the visit.");
    if (visited.getTime() > Date.now() + 5 * 60_000) return setProblem("The visit date cannot be in the future.");
    onSubmit(values);
  }

  const location = values.location;

  return (
    <form className="stack" onSubmit={handleSubmit} noValidate>
      {error ? <Notice kind="error">{error}</Notice> : null}
      {problem ? <Notice kind="warn">{problem}</Notice> : null}

      <div className="stack">
        <strong>1. Where is this spot?</strong>
        <MapView
          height={300}
          zoom={location ? 15 : 11}
          center={location ?? NAIROBI}
          picker={{ value: location, onChange: (p) => set("location", { lat: p.lat, lng: p.lng }) }}
          focus={focus}
        />
        <div className="row">
          <button type="button" className="btn btn-secondary" onClick={() => void useMyLocation()} disabled={locating}>
            {locating ? "Finding you..." : "📍 Use my current location"}
          </button>
          <span className="muted small">
            {location ? `Selected: ${location.lat.toFixed(5)}, ${location.lng.toFixed(5)}${location.accuracy ? ` (accurate to about ${Math.round(location.accuracy)} m)` : ""}` : "Click the map to drop a pin. Drag the pin to adjust."}
          </span>
        </div>
      </div>

      <div className="stack">
        <strong>2. Tell the story</strong>
        <div className="field">
          <label htmlFor="mark-title">Title</label>
          <input id="mark-title" type="text" maxLength={120} value={values.title} onChange={(e) => set("title", e.target.value)} required />
        </div>
        <div className="field">
          <label htmlFor="mark-description">Description</label>
          <textarea id="mark-description" rows={4} maxLength={2000} value={values.description} onChange={(e) => set("description", e.target.value)} />
          <div className="row">
            <button type="button" className="btn btn-ghost" onClick={() => void suggest()} disabled={aiBusy}>
              {aiBusy ? "Thinking..." : "✨ Suggest a description"}
            </button>
            <span className="muted small">Only the text above is sent to the AI helper, never your location.</span>
          </div>
          {aiError ? <Notice kind="info">{aiError}</Notice> : null}
          {ai ? (
            <div className="stack">
              {ai.descriptions.map((text) => (
                <button type="button" className="card ai-suggestion" key={text} onClick={() => set("description", text)}>
                  {text}
                </button>
              ))}
              {ai.tags.length > 0 ? (
                <div className="row">
                  {ai.tags.map((tag) => (
                    <button type="button" className="chip" key={tag} onClick={() => set("tags", [...new Set([...parseTags(values.tags), tag])].join(", "))}>
                      + #{tag}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
        <div className="field">
          <label htmlFor="mark-place">Place name (optional)</label>
          <input id="mark-place" type="text" maxLength={160} value={values.placeName} onChange={(e) => set("placeName", e.target.value)} placeholder="For example: Tabaka soapstone carvers" />
        </div>
        <div className="row">
          <div className="field grow">
            <label htmlFor="mark-category">Category</label>
            <select id="mark-category" value={values.category} onChange={(e) => set("category", e.target.value as Category)}>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {categoryEmoji(c)} {CATEGORY_LABEL[c]}
                </option>
              ))}
            </select>
          </div>
          <div className="field grow">
            <label htmlFor="mark-transport">How did you get there?</label>
            <select id="mark-transport" value={values.transportMode} onChange={(e) => set("transportMode", e.target.value as TransportMode | "")}>
              <option value="">Not saying</option>
              {TRANSPORTS.map((t) => (
                <option key={t} value={t}>
                  {transportEmoji(t)} {TRANSPORT_LABEL[t]}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="row">
          <div className="field grow">
            <label htmlFor="mark-date">When were you there?</label>
            <input id="mark-date" type="datetime-local" value={values.visitedAt} max={toLocalInput(new Date())} onChange={(e) => set("visitedAt", e.target.value)} required />
          </div>
          <div className="field grow">
            <label htmlFor="mark-tags">Tags (optional)</label>
            <input id="mark-tags" type="text" value={values.tags} onChange={(e) => set("tags", e.target.value)} placeholder="hike, sunrise, family" />
          </div>
        </div>
      </div>

      <div className="stack">
        <strong>3. Who can see it?</strong>
        <div className="stack" role="radiogroup" aria-label="Who can see this mark">
          {VISIBILITIES.map((v) => (
            <label className="checkbox-row" key={v}>
              <input type="radio" name="visibility" checked={values.visibility === v} onChange={() => set("visibility", v)} />
              <span>
                <strong>{VISIBILITY_LABEL[v]}</strong>
                <br />
                <span className="muted small">{VISIBILITY_TEXT[v]}</span>
              </span>
            </label>
          ))}
        </div>
        <label className="checkbox-row">
          <input type="checkbox" checked={values.hideExactLocation} onChange={(e) => set("hideExactLocation", e.target.checked)} />
          <span>
            <strong>Hide the exact location</strong>
            <br />
            <span className="muted small">Other people see only an approximate area, and this mark never shows up in their nearby or map results.</span>
          </span>
        </label>
        {trailAvailable ? (
          <label className="checkbox-row">
            <input type="checkbox" checked={values.shareTrail} onChange={(e) => set("shareTrail", e.target.checked)} disabled={values.hideExactLocation} />
            <span>
              <strong>Show my footstep trail to people who can see this mark</strong>
              <br />
              <span className="muted small">{values.hideExactLocation ? "Not available while the exact location is hidden." : "A trail reveals the exact route you walked."}</span>
            </span>
          </label>
        ) : null}
      </div>

      {children}

      <button type="submit" className="btn btn-primary" disabled={busy}>
        {busy ? "Saving..." : submitLabel}
      </button>
    </form>
  );
}

// File: web/src/components/MarkForm.tsx
// End of file