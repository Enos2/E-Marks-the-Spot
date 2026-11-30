/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/PhotoTools.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The two photo components of the website: PhotoPicker (choose pictures BEFORE a mark exists, shown as previews and uploaded after the mark is
 *   created) and PhotoManager (add or remove pictures of a mark that already exists).
 *
 * DETAILED EXPLANATION:
 *   PhotoPicker
 *     - Choose several pictures (on a phone the browser also offers the camera). Only images up to 15 MB are accepted, up to the limit the
 *       server allows per mark (10 by default). Each picture has a preview and a "remove" button. The parent keeps the File list and uploads
 *       the pictures after the mark is created (see pages/marks-new.page.tsx).
 *   PhotoManager
 *     - Shows the mark's current photos with a delete button each, and an "Add photos" button that uploads at once: ask our server for a signed
 *       upload, send the picture straight to Cloudinary, tell our server it is done (uploadMarkPhoto in lib/endpoints.ts). Progress and
 *       errors are shown per picture.
 *   If photo uploading is not set up on the server yet (no Cloudinary keys), both show a friendly note instead of failing later.
 *
 * CONNECTS TO: lib/endpoints.ts (mediaApi, uploadMarkPhoto), lib/format.ts (thumbnailUrl), components/ui.tsx (Notice), styles/marks.css.
 *
 * AI NOTE: Previews use temporary object URLs that are released when the list changes (no memory leak). Never upload without the server's signature.
 */
import { useEffect, useMemo, useState } from "react";
import { describeError } from "../lib/api";
import { mediaApi, uploadMarkPhoto, type MediaItem } from "../lib/endpoints";
import { thumbnailUrl } from "../lib/format";
import { useAsync } from "../lib/hooks";
import { Notice } from "./ui";
import "../styles/marks.css";

const MAX_BYTES = 15_000_000;

function usePhotoStatus() {
  return useAsync(() => mediaApi.status(), []);
}

export function PhotoPicker({ files, onChange, max, disabled = false }: { files: File[]; onChange: (files: File[]) => void; max: number; disabled?: boolean }) {
  const status = usePhotoStatus();
  const [error, setError] = useState<string | null>(null);
  const previews = useMemo(() => files.map((file) => URL.createObjectURL(file)), [files]);
  useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews]);

  function add(list: FileList | null) {
    if (!list) return;
    setError(null);
    const next = [...files];
    for (const file of Array.from(list)) {
      if (!file.type.startsWith("image/")) {
        setError("Only pictures can be added.");
        continue;
      }
      if (file.size > MAX_BYTES) {
        setError(`"${file.name}" is bigger than 15 MB.`);
        continue;
      }
      if (next.length >= max) {
        setError(`You can add up to ${max} photos.`);
        break;
      }
      next.push(file);
    }
    onChange(next);
  }

  if (status.data && !status.data.enabled) {
    return <Notice kind="info">Photo uploads are not switched on for this server yet. You can add photos to the mark later.</Notice>;
  }

  return (
    <div className="stack">
      <div className="field">
        <label htmlFor="photo-input">Photos (optional, up to {max})</label>
        <input id="photo-input" type="file" accept="image/*" multiple disabled={disabled || files.length >= max} onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
      </div>
      {error ? <Notice kind="warn">{error}</Notice> : null}
      {files.length > 0 ? (
        <div className="photo-grid">
          {files.map((file, index) => (
            <div className="photo-tile" key={`${file.name}-${index}`}>
              <img src={previews[index]} alt={file.name} />
              <button type="button" className="photo-remove" onClick={() => onChange(files.filter((_, i) => i !== index))} disabled={disabled} aria-label={`Remove ${file.name}`}>
                ✕
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function PhotoManager({ markId, media, max, onChange }: { markId: string; media: MediaItem[]; max: number; onChange: (media: MediaItem[]) => void }) {
  const status = usePhotoStatus();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function upload(list: FileList | null) {
    if (!list || list.length === 0) return;
    setError(null);
    setBusy(true);
    let current = [...media];
    const problems: string[] = [];
    const files = Array.from(list);
    for (let i = 0; i < files.length; i++) {
      const file = files[i]!;
      if (current.length >= max) {
        problems.push(`You can have up to ${max} photos.`);
        break;
      }
      if (!file.type.startsWith("image/") || file.size > MAX_BYTES) {
        problems.push(`"${file.name}" is not a picture under 15 MB.`);
        continue;
      }
      setProgress(`Uploading ${i + 1} of ${files.length}...`);
      try {
        const attached = await uploadMarkPhoto(markId, file);
        current = [...current, { id: attached.id, url: attached.url, kind: "photo", width: null, height: null, caption: attached.caption, sortOrder: attached.sortOrder }];
        onChange(current);
      } catch (err) {
        problems.push(`"${file.name}": ${describeError(err)}`);
      }
    }
    setProgress(null);
    setBusy(false);
    if (problems.length > 0) setError(problems.join(" "));
  }

  async function remove(id: string) {
    setError(null);
    try {
      await mediaApi.remove(id);
      onChange(media.filter((m) => m.id !== id));
    } catch (err) {
      setError(describeError(err));
    }
  }

  if (status.data && !status.data.enabled) {
    return <Notice kind="info">Photo uploads are not switched on for this server yet.</Notice>;
  }

  return (
    <div className="stack">
      <strong>Photos ({media.length}/{max})</strong>
      {media.length > 0 ? (
        <div className="photo-grid">
          {media.map((m) => (
            <div className="photo-tile" key={m.id}>
              <img src={thumbnailUrl(m.url, 300)} alt={m.caption ?? "Photo"} />
              <button type="button" className="photo-remove" onClick={() => void remove(m.id)} aria-label="Delete photo">
                ✕
              </button>
            </div>
          ))}
        </div>
      ) : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
      {progress ? <span className="muted small">{progress}</span> : null}
      <div className="field">
        <label htmlFor="photo-add">Add photos</label>
        <input id="photo-add" type="file" accept="image/*" multiple disabled={busy || media.length >= max} onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} />
      </div>
    </div>
  );
}

// File: web/src/components/PhotoTools.tsx
// End of file