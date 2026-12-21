/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/place-detail.page.tsx
 * STATUS: UPDATED FILE - shows the business logo and photo gallery (approved pictures only; a photo opens full size in a window).
 *
 * PURPOSE:
 *   One business in Places (/places/:slug): what it is, where it is, how to contact it, its pictures, the treasure hunts it sponsors, and a way to report a listing that looks wrong. Open to everyone.
 *
 * DETAILED EXPLANATION:
 *   - Shows the name, kind, a "Featured" label when it is, the logo, description, address, opening hours, up to 4 photos, a map with the place, "Directions" (opens your maps app), "Call" and "Website"
 *     buttons. The map point is public on purpose (the business entered it). No names of members appear on this page.
 *   - PICTURES: only pictures a moderator approved are shown. Clicking a photo opens it in a window.
 *   - SPONSORED HUNTS: open hunts that this business sponsors are listed with the label "Sponsored".
 *   - REPORT: a signed-in member can report the listing with a reason; moderators review it. A business owner cannot report their own listing.
 *   - A listing that is not public (pending, expired, suspended) answers "not found" here.
 *   - External links open in a new tab with noopener.
 *
 * CONNECTS TO: lib/business-api.ts, lib/business-images-api.ts, lib/format.ts (thumbnailUrl), components/MapView.tsx, components/ui.tsx, lib/auth.tsx.
 */
import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import MapView from "../components/MapView";
import { EmptyState, Modal, Notice, PageHeader, Spinner } from "../components/ui";
import { describeError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { BUSINESS_CATEGORY_EMOJI, BUSINESS_CATEGORY_LABEL, businessApi } from "../lib/business-api";
import { businessImagesApi } from "../lib/business-images-api";
import { thumbnailUrl } from "../lib/format";
import { useAsync } from "../lib/hooks";
import type { PageRoute } from "../lib/page-registry";
import "../styles/pages.css";

export const route: PageRoute = { path: "/places/:slug", access: "public", title: "Place" };

export default function PlaceDetailPage() {
  const { slug = "" } = useParams();
  const { status } = useAuth();
  const place = useAsync(() => businessApi.bySlug(slug), [slug]);
  const images = useAsync(() => businessImagesApi.bySlug(slug), [slug]);
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState<string | null>(null);

  async function sendReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!place.data) return;
    setBusy(true);
    setError(null);
    try {
      await businessApi.report(place.data.business.id, reason.trim());
      setMessage("Thank you. A moderator will look at this listing.");
      setReporting(false);
      setReason("");
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  if (place.loading && !place.data) return <Spinner label="Loading..." />;
  if (place.error || !place.data) {
    return (
      <EmptyState
        icon="🔎"
        title="Place not found"
        action={
          <Link to="/places" className="btn btn-primary">
            Back to Places
          </Link>
        }
      >
        This place is not listed right now.
      </EmptyState>
    );
  }

  const b = place.data.business;
  const directions = `https://www.google.com/maps/dir/?api=1&destination=${b.lat},${b.lng}`;
  const logo = images.data?.logo ?? null;
  const photos = images.data?.photos ?? [];

  return (
    <>
      <PageHeader
        title={`${BUSINESS_CATEGORY_EMOJI[b.category]} ${b.name}`}
        subtitle={BUSINESS_CATEGORY_LABEL[b.category]}
        actions={
          <Link to="/places" className="btn btn-secondary">
            All places
          </Link>
        }
      />
      {message ? <Notice kind="ok">{message}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}

      <div className="card settings-card">
        <div className="row">
          {logo ? <img src={logo} alt={`${b.name} logo`} width={72} height={72} style={{ borderRadius: 14, objectFit: "cover" }} /> : null}
          {b.featured ? <span className="badge">Featured</span> : null}
        </div>
        {b.description ? <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{b.description}</p> : null}
        <ul className="fact-list">
          {b.addressText ? (
            <li>
              <span className="muted">Address</span>
              <strong>{b.addressText}</strong>
            </li>
          ) : null}
          {b.openingHours ? (
            <li>
              <span className="muted">Opening hours</span>
              <strong style={{ whiteSpace: "pre-wrap" }}>{b.openingHours}</strong>
            </li>
          ) : null}
        </ul>
        <div className="row">
          <a className="btn btn-primary" href={directions} target="_blank" rel="noopener noreferrer">
            Directions
          </a>
          {b.phone ? (
            <a className="btn btn-secondary" href={`tel:${b.phone}`}>
              Call {b.phone}
            </a>
          ) : null}
          {b.website ? (
            <a className="btn btn-secondary" href={b.website} target="_blank" rel="noopener noreferrer">
              Website
            </a>
          ) : null}
        </div>
      </div>

      {photos.length > 0 ? (
        <div className="photo-grid" aria-label="Photos">
          {photos.map((p) => (
            <button type="button" className="photo-tile" key={p.id} onClick={() => setZoomed(p.url)} aria-label="Open photo" style={{ border: 0, padding: 0, cursor: "zoom-in" }}>
              <img src={thumbnailUrl(p.url, 500)} alt="" loading="lazy" />
            </button>
          ))}
        </div>
      ) : null}
      {zoomed ? (
        <Modal open title={b.name} onClose={() => setZoomed(null)} wide>
          <img src={zoomed} alt="" style={{ width: "100%", borderRadius: 10 }} />
        </Modal>
      ) : null}

      <MapView height={260} pins={[{ id: b.id, lat: b.lat, lng: b.lng, title: b.name, emoji: BUSINESS_CATEGORY_EMOJI[b.category] }]} fit center={{ lat: b.lat, lng: b.lng }} zoom={15} />

      {b.sponsoredHunts.length > 0 ? (
        <div className="card settings-card">
          <h2>Treasure hunts sponsored by {b.name}</h2>
          {b.sponsoredHunts.map((h) => (
            <div className="settings-row" key={h.id}>
              <div>
                <Link to={`/hunts/${h.id}`}>
                  <strong>🏆 {h.title}</strong>
                </Link>
                <div className="muted small">
                  <span className="badge badge-neutral">Sponsored</span> {h.message ?? ""}
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {status === "authenticated" ? (
        <div>
          <button type="button" className="btn btn-ghost" onClick={() => setReporting(true)}>
            Report this listing
          </button>
        </div>
      ) : null}

      {reporting ? (
        <Modal open title="Report this listing" onClose={() => setReporting(false)}>
          <form className="stack" onSubmit={sendReport}>
            <p className="muted" style={{ margin: 0 }}>Tell the moderators what is wrong (for example: it is closed, it is not what it says, or it is misleading).</p>
            <div className="field">
              <label htmlFor="report-reason">What is wrong?</label>
              <textarea id="report-reason" rows={4} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} required />
            </div>
            <button type="submit" className="btn btn-primary" disabled={busy || reason.trim().length < 3} style={{ justifySelf: "start" }}>
              {busy ? "Sending..." : "Send report"}
            </button>
          </form>
        </Modal>
      ) : null}
    </>
  );
}

// File: web/src/pages/place-detail.page.tsx
// End of file