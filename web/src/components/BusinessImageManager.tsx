/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/BusinessImageManager.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Lets a business owner manage the logo and photos of one listing, inside the "My places" page.
 *
 * DETAILED EXPLANATION:
 *   - Shows the logo and up to 4 photos with a status chip: "Waiting for review" (only you and the moderators can see it) or "Live" (public while the listing is public).
 *   - "Upload logo" (a new logo replaces the old one) and "Add photos" (up to 4). Only pictures up to 15 MB are accepted. Each picture is sent straight to Cloudinary, then the server is told.
 *   - Delete removes a picture and its cloud copy. Pictures are checked by a moderator before the public sees them.
 *   - If photo uploads are not switched on for the server yet, a friendly note is shown instead.
 *
 * CONNECTS TO: lib/business-images-api.ts, lib/endpoints.ts (mediaApi.status), lib/format.ts (thumbnailUrl), components/ui.tsx.
 */
import { useState } from "react";
import { describeError } from "../lib/api";
import { adminBusinessImagesApi as _unused, businessImagesApi, uploadBusinessImage, type ImageKind } from "../lib/business-images-api";
import { mediaApi } from "../lib/endpoints";
import { thumbnailUrl } from "../lib/format";
import { useAsync } from "../lib/hooks";
import { Notice } from "./ui";

void _unused;
const MAX_BYTES = 15_000_000;
const MAX_PHOTOS = 4;

export default function BusinessImageManager({ businessId, businessName }: { businessId: string; businessName: string }) {
  const status = useAsync(() => mediaApi.status(), []);
  const images = useAsync(() => businessImagesApi.mine(businessId), [businessId]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const items = images.data?.items ?? [];
  const logo = items.find((i) => i.kind === "logo");
  const photos = items.filter((i) => i.kind === "photo");

  async function upload(list: FileList | null, kind: ImageKind) {
    if (!list || list.length === 0) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    const problems: string[] = [];
    let count = photos.length;
    for (const file of Array.from(list)) {
      if (!file.type.startsWith("image/") || file.size > MAX_BYTES) {
        problems.push(`"${file.name}" is not a picture under 15 MB.`);
        continue;
      }
      if (kind === "photo" && count >= MAX_PHOTOS) {
        problems.push(`A listing can have up to ${MAX_PHOTOS} photos.`);
        break;
      }
      try {
        await uploadBusinessImage(businessId, kind, file);
        if (kind === "photo") count += 1;
      } catch (err) {
        problems.push(`"${file.name}": ${describeError(err)}`);
      }
      if (kind === "logo") break;
    }
    setBusy(false);
    images.reload();
    if (problems.length > 0) setError(problems.join(" "));
    else setMessage("Uploaded. A moderator will check it before it shows to the public.");
  }

  async function remove(id: string) {
    setError(null);
    try {
      await businessImagesApi.remove(businessId, id);
      images.reload();
    } catch (err) {
      setError(describeError(err));
    }
  }

  if (status.data && !status.data.enabled) return <Notice kind="info">Photo uploads are not switched on for this server yet.</Notice>;

  const chip = (s: string) => <span className={`badge ${s === "approved" ? "" : "badge-warn"}`}>{s === "approved" ? "Live" : "Waiting for review"}</span>;

  return (
    <div className="stack" style={{ borderTop: "1px solid var(--border)", paddingTop: 12 }}>
      <strong>Logo and photos of {businessName}</strong>
      <span className="muted small">Pictures are checked by a moderator before the public sees them. Use your own pictures only.</span>
      {message ? <Notice kind="ok">{message}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}

      <div className="row">
        {logo ? (
          <div className="stack" style={{ gap: 4 }}>
            <img src={logo.url} alt={`${businessName} logo`} width={96} height={96} style={{ borderRadius: 12, objectFit: "cover" }} />
            {chip(logo.status)}
            <button type="button" className="btn btn-ghost" onClick={() => void remove(logo.id)}>
              Delete logo
            </button>
          </div>
        ) : (
          <span className="muted small">No logo yet.</span>
        )}
        <div className="field">
          <label htmlFor={`logo-${businessId}`}>{logo ? "Replace the logo" : "Upload a logo"}</label>
          <input id={`logo-${businessId}`} type="file" accept="image/*" disabled={busy} onChange={(e) => { void upload(e.target.files, "logo"); e.target.value = ""; }} />
        </div>
      </div>

      <div className="photo-grid">
        {photos.map((p) => (
          <div className="stack" style={{ gap: 4 }} key={p.id}>
            <div className="photo-tile">
              <img src={thumbnailUrl(p.url, 300)} alt="" />
              <button type="button" className="photo-remove" onClick={() => void remove(p.id)} aria-label="Delete photo">
                ✕
              </button>
            </div>
            {chip(p.status)}
          </div>
        ))}
      </div>
      <div className="field">
        <label htmlFor={`photos-${businessId}`}>Add photos ({photos.length}/{MAX_PHOTOS})</label>
        <input id={`photos-${businessId}`} type="file" accept="image/*" multiple disabled={busy || photos.length >= MAX_PHOTOS} onChange={(e) => { void upload(e.target.files, "photo"); e.target.value = ""; }} />
      </div>
      {busy ? <span className="muted small">Uploading...</span> : null}
    </div>
  );
}

// File: web/src/components/BusinessImageManager.tsx
// End of file