/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/MarkBody.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The read-only picture of a mark: photo gallery, title, who marked it and when, where, how they travelled, who can see it, the description,
 *   tags, trail facts, and a map. Used by the mark page (/marks/:id) and by the shared-link page (/s/:token).
 *
 * DETAILED EXPLANATION:
 *   - GALLERY: the first photo is large; small thumbnails below switch it; clicking the large photo opens it full-size in a window.
 *   - MAP PRIVACY: if the owner hid the exact location (`location.approximate`), the map shows a translucent CIRCLE of about 400 m around the
 *     approximate position and a note; the exact spot is never drawn and no coordinates are printed. Otherwise it shows a pin.
 *   - TRAIL: when the page passes the walked path (`trailPoints`, [lat, lng] pairs) it is drawn as a line and the map zooms to fit it.
 *   - The component only displays: likes, comments, sharing and editing are added by the page around it.
 *
 * CONNECTS TO: components/MapView.tsx, components/ui.tsx (Avatar, Modal), lib/format.ts, lib/endpoints.ts (PublicMark).
 *
 * AI NOTE: Render user text (title, description, captions) only as text. Never use dangerouslySetInnerHTML.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import type { PublicMark } from "../lib/endpoints";
import { CATEGORY_LABEL, TRANSPORT_LABEL, VISIBILITY_LABEL, categoryEmoji, formatDate, formatDistance, formatDuration, thumbnailUrl, transportEmoji, visibilityIcon } from "../lib/format";
import MapView from "./MapView";
import { Avatar, Modal } from "./ui";
import "../styles/marks.css";

export default function MarkBody({ mark, trailPoints }: { mark: PublicMark; trailPoints?: Array<[number, number]> | null }) {
  const [index, setIndex] = useState(0);
  const [zoomed, setZoomed] = useState(false);
  const current = mark.media[index] ?? mark.media[0];
  const approximate = mark.location.approximate;

  return (
    <div className="stack">
      {mark.media.length > 0 && current ? (
        <div className="gallery">
          <button type="button" className="gallery-main" onClick={() => setZoomed(true)} aria-label="Open photo full size">
            <img src={current.url} alt={current.caption ?? mark.title} />
          </button>
          {mark.media.length > 1 ? (
            <div className="gallery-thumbs">
              {mark.media.map((m, i) => (
                <button type="button" key={m.id} className={i === index ? "selected" : ""} onClick={() => setIndex(i)} aria-label={`Show photo ${i + 1}`}>
                  <img src={thumbnailUrl(m.url, 200)} alt="" loading="lazy" />
                </button>
              ))}
            </div>
          ) : null}
          <Modal open={zoomed} title={mark.title} onClose={() => setZoomed(false)} wide>
            <img className="gallery-full" src={current.url} alt={current.caption ?? mark.title} />
            {current.caption ? <p className="muted">{current.caption}</p> : null}
          </Modal>
        </div>
      ) : null}

      <header className="stack">
        <h1 style={{ margin: 0 }}>{mark.title}</h1>
        <Link to={`/u/${mark.owner.username}`} className="row">
          <Avatar person={mark.owner} size={32} />
          <strong>{mark.owner.displayName}</strong>
          <span className="muted">@{mark.owner.username}</span>
        </Link>
        <p className="muted" style={{ margin: 0 }}>
          {categoryEmoji(mark.category)} {CATEGORY_LABEL[mark.category] ?? mark.category}
          {approximate ? " · 📍 Approximate area" : mark.placeName ? ` · 📍 ${mark.placeName}` : ""}
          {mark.transportMode ? ` · ${transportEmoji(mark.transportMode)} ${TRANSPORT_LABEL[mark.transportMode] ?? mark.transportMode}` : ""} · {formatDate(mark.visitedAt)} ·{" "}
          {visibilityIcon(mark.visibility)} {VISIBILITY_LABEL[mark.visibility] ?? mark.visibility}
        </p>
      </header>

      {mark.description ? <p className="pre-wrap">{mark.description}</p> : null}
      {mark.tags.length > 0 ? (
        <div className="row">
          {mark.tags.map((tag) => (
            <span className="chip" key={tag}>
              #{tag}
            </span>
          ))}
        </div>
      ) : null}

      {mark.trail.available && mark.trail.distanceM !== null ? (
        <p className="muted">
          👣 Footstep trail: {formatDistance(mark.trail.distanceM)}
          {mark.trail.durationS ? ` in ${formatDuration(mark.trail.durationS)}` : ""}
        </p>
      ) : null}

      <div className="stack">
        <MapView
          height={280}
          zoom={approximate ? 14 : 15}
          center={{ lat: mark.location.lat, lng: mark.location.lng }}
          pins={approximate ? [] : [{ id: mark.id, lat: mark.location.lat, lng: mark.location.lng, title: mark.title, emoji: categoryEmoji(mark.category) }]}
          circle={approximate ? { lat: mark.location.lat, lng: mark.location.lng, radiusM: 400 } : null}
          trail={trailPoints ?? null}
          fit={Boolean(trailPoints && trailPoints.length > 1)}
        />
        {approximate ? <span className="muted small">The owner chose to hide the exact location. The circle shows only the general area.</span> : null}
      </div>
    </div>
  );
}

// File: web/src/components/MarkBody.tsx
// End of file