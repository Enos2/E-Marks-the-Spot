/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/CollectionForm.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The small form for a collection's details (title, description, who can see it). Used to CREATE a collection and to EDIT one.
 *
 * DETAILED EXPLANATION:
 *   Fields: title (required, up to 80 characters), description (optional, up to 500), and "Who can see it" (only me / friends / everyone, same wording as marks).
 *   The reminder under the visibility choice explains the privacy rule: marks inside a collection keep their own privacy, so a private mark never shows to other people, even in a public collection.
 *   Exports helpers that turn the values into what the server expects: emptyCollectionValues(), valuesFromCollection(), buildCollectionInput() (create) and buildCollectionPatch() (edit; an empty
 *   description is sent as null, which clears it).
 *
 * CONNECTS TO: lib/collections-api.ts (types), lib/format.ts (VISIBILITY_LABEL), components/ui.tsx.
 */
import { useState, type FormEvent } from "react";
import type { Collection, CollectionInput, CollectionPatch } from "../lib/collections-api";
import type { Visibility } from "../lib/endpoints";
import { VISIBILITY_LABEL } from "../lib/format";
import { Notice } from "./ui";

export interface CollectionFormValues {
  title: string;
  description: string;
  visibility: Visibility;
}

export function emptyCollectionValues(): CollectionFormValues {
  return { title: "", description: "", visibility: "private" };
}

export function valuesFromCollection(c: Collection): CollectionFormValues {
  return { title: c.title, description: c.description ?? "", visibility: c.visibility };
}

export function buildCollectionInput(v: CollectionFormValues): CollectionInput {
  return { title: v.title.trim(), ...(v.description.trim() ? { description: v.description.trim() } : {}), visibility: v.visibility };
}

export function buildCollectionPatch(v: CollectionFormValues): CollectionPatch {
  return { title: v.title.trim(), description: v.description.trim() ? v.description.trim() : null, visibility: v.visibility };
}

export default function CollectionForm({
  initial,
  busy,
  error,
  submitLabel,
  onSubmit,
}: {
  initial: CollectionFormValues;
  busy: boolean;
  error: string | null;
  submitLabel: string;
  onSubmit: (values: CollectionFormValues) => void;
}) {
  const [v, setV] = useState<CollectionFormValues>(initial);
  const [problem, setProblem] = useState<string | null>(null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProblem(null);
    if (!v.title.trim()) return setProblem("Give the collection a title.");
    onSubmit(v);
  }

  return (
    <form className="stack" onSubmit={handleSubmit} noValidate>
      {error ? <Notice kind="error">{error}</Notice> : null}
      {problem ? <Notice kind="warn">{problem}</Notice> : null}
      <div className="field">
        <label htmlFor="col-title">Title</label>
        <input id="col-title" type="text" maxLength={80} value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} placeholder="Weekend in Naivasha" required />
      </div>
      <div className="field">
        <label htmlFor="col-description">Description (optional)</label>
        <textarea id="col-description" rows={3} maxLength={500} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} />
      </div>
      <div className="field">
        <label htmlFor="col-visibility">Who can see it</label>
        <select id="col-visibility" value={v.visibility} onChange={(e) => setV({ ...v, visibility: e.target.value as Visibility })}>
          {(["private", "friends", "public"] as Visibility[]).map((option) => (
            <option key={option} value={option}>
              {VISIBILITY_LABEL[option]}
            </option>
          ))}
        </select>
        <span className="hint">Marks inside keep their own privacy: a private mark is never shown to other people, even in a public collection.</span>
      </div>
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {busy ? "Saving..." : submitLabel}
      </button>
    </form>
  );
}

// File: web/src/components/CollectionForm.tsx
// End of file