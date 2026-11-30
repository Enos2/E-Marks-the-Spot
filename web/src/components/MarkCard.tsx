/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/MarkCard.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The card that shows one mark (a remembered place) in every list of the website: home, My Marks, Explore, search results, profiles and the feed.
 *
 * DETAILED EXPLANATION:
 *   - Shows the first photo (a small version for speed) or a category emoji, the title (a link to the full mark page), who marked it, when it
 *     was visited, where, how they travelled, who can see it, and the counts of likes, comments and reshares.
 *   - PRIVACY: when the owner chose "hide exact location", the server already replaced the coordinates with an approximate area and removed the
 *     place name. The card then says "Approximate area" and NEVER prints coordinates.
 *   - LIKE BUTTON: works right on the card with an instant ("optimistic") update; if the server refuses, the heart goes back and nothing is lost.
 *     Signed-out visitors can still see cards; the like button is disabled for them.
 *   - The card does not fetch anything by itself except the like action. The page that shows it owns the list.
 *
 * CONNECTS TO: lib/endpoints.ts (socialApi.like / unlike), lib/format.ts, components/ui.tsx (Avatar), lib/auth.tsx.
 *
 * AI NOTE: The links point to /marks/:id (mark page) and /u/:username (profile page); both pages are added in later stages.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { socialApi, type PublicMark } from "../lib/endpoints";
import { categoryEmoji, formatDate, thumbnailUrl, transportEmoji, visibilityIcon } from "../lib/format";
import { Avatar } from "./ui";

export default function MarkCard({ mark }: { mark: PublicMark }) {
  const { status } = useAuth();
  const [liked, setLiked] = useState(mark.likedByMe);
  const [likes, setLikes] = useState(mark.stats.likes);
  const [busy, setBusy] = useState(false);

  async function toggleLike() {
    if (busy || status !== "authenticated") return;
    setBusy(true);
    const wasLiked = liked;
    setLiked(!wasLiked);
    setLikes((n) => n + (wasLiked ? -1 : 1));
    try {
      const result = wasLiked ? await socialApi.unlike(mark.id) : await socialApi.like(mark.id);
      setLiked(result.liked);
      setLikes(result.likes);
    } catch {
      setLiked(wasLiked);
      setLikes(mark.stats.likes);
    } finally {
      setBusy(false);
    }
  }

  const cover = mark.media[0];
  const where = mark.location.approximate ? "Approximate area" : mark.placeName ?? "Marked spot";

  return (
    <article className="card mark-card">
      <Link to={`/marks/${mark.id}`} className="mark-card-cover" aria-label={`Open ${mark.title}`}>
        {cover ? (
          <img src={thumbnailUrl(cover.url)} alt={cover.caption ?? mark.title} loading="lazy" />
        ) : (
          <span className="mark-card-emoji" aria-hidden="true">
            {categoryEmoji(mark.category)}
          </span>
        )}
      </Link>

      <div className="mark-card-body">
        <h3>
          <Link to={`/marks/${mark.id}`}>{mark.title}</Link>
        </h3>
        <div className="mark-card-meta">
          <Link to={`/u/${mark.owner.username}`} className="row">
            <Avatar person={mark.owner} size={22} />
            <span>{mark.owner.displayName}</span>
          </Link>
        </div>
        <p className="muted small">
          {categoryEmoji(mark.category)} {where}
          {mark.transportMode ? ` · ${transportEmoji(mark.transportMode)}` : ""} · {formatDate(mark.visitedAt)}
        </p>
        {mark.tags.length > 0 ? (
          <div className="row">
            {mark.tags.slice(0, 3).map((tag) => (
              <span className="chip" key={tag}>
                #{tag}
              </span>
            ))}
          </div>
        ) : null}
        <div className="mark-card-stats">
          <button
            type="button"
            className={`like-btn${liked ? " liked" : ""}`}
            onClick={() => void toggleLike()}
            disabled={status !== "authenticated"}
            aria-pressed={liked}
            aria-label={liked ? "Unlike" : "Like"}
          >
            {liked ? "❤️" : "🤍"} {likes}
          </button>
          <span title="Comments">💬 {mark.stats.comments}</span>
          <span title="Reshares">🔁 {mark.stats.reshares}</span>
          <span title={`Visible to: ${mark.visibility}`} aria-label={`Visible to: ${mark.visibility}`}>
            {visibilityIcon(mark.visibility)}
          </span>
        </div>
      </div>
    </article>
  );
}

// File: web/src/components/MarkCard.tsx
// End of file