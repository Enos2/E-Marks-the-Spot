/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/CollectionCard.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The card that represents one collection in lists (the Collections page and profiles): a photo mosaic, the title, who can see it, how many marks it holds and, optionally, the owner.
 *
 * DETAILED EXPLANATION:
 *   Clicking the card opens /collections/<id>. The mosaic shows up to three photos from marks the viewer may see (the server only sends those); with none it shows a folder icon.
 *   `showOwner` adds "by @username" (used when viewing other people's collections). The mark count also counts only marks the viewer may see.
 *
 * CONNECTS TO: lib/collections-api.ts, lib/format.ts, styles/collections.css.
 */
import { Link } from "react-router-dom";
import type { Collection } from "../lib/collections-api";
import { VISIBILITY_LABEL, thumbnailUrl } from "../lib/format";
import "../styles/collections.css";

export default function CollectionCard({ collection, showOwner = false }: { collection: Collection; showOwner?: boolean }) {
  return (
    <Link to={`/collections/${collection.id}`} className="card collection-card">
      <div className="collection-covers">
        {collection.covers.length > 0 ? (
          collection.covers.map((url, index) => <img key={`${url}-${index}`} src={thumbnailUrl(url, 400)} alt="" loading="lazy" />)
        ) : (
          <span className="collection-empty" aria-hidden="true">
            🗂️
          </span>
        )}
      </div>
      <div className="row" style={{ flexWrap: "nowrap" }}>
        <strong style={{ flex: 1 }}>{collection.title}</strong>
        <span className="badge badge-neutral">{VISIBILITY_LABEL[collection.visibility]}</span>
      </div>
      <span className="muted small">
        {collection.markCount} mark{collection.markCount === 1 ? "" : "s"}
        {showOwner ? ` · by @${collection.owner.username}` : ""}
      </span>
    </Link>
  );
}

// File: web/src/components/CollectionCard.tsx
// End of file