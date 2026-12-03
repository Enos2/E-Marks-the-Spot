/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/hunts/Leaderboard.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The leaderboard tab of a treasure hunt: who is winning.
 *
 * DETAILED EXPLANATION:
 *   Players are ranked by points; when points are equal, whoever reached them first ranks higher. Each row shows the rank, the player, how many checkpoints they found
 *   out of the total, and their points. The member's own row is highlighted. The list refreshes by itself every 30 seconds and with the "Refresh" button.
 *   Only members of the hunt can see it. The creator of the hunt is not listed (they do not play).
 *
 * CONNECTS TO: lib/endpoints.ts (huntsApi.leaderboard), lib/hooks.ts, components/ui.tsx.
 */
import { huntsApi } from "../../lib/endpoints";
import { timeAgo } from "../../lib/format";
import { useAsync, useInterval } from "../../lib/hooks";
import { Avatar, EmptyState, Notice, Spinner } from "../ui";
import "../../styles/hunts.css";

export default function Leaderboard({ huntId }: { huntId: string }) {
  const board = useAsync(() => huntsApi.leaderboard(huntId), [huntId]);
  useInterval(() => board.reload(), 30_000);

  if (board.loading && !board.data) return <Spinner label="Loading the leaderboard..." />;
  if (board.error || !board.data) return <Notice kind="error">{board.error ?? "The leaderboard could not be loaded."}</Notice>;

  return (
    <div className="stack">
      <div className="spread">
        <strong>{board.data.items.length} player{board.data.items.length === 1 ? "" : "s"}</strong>
        <button type="button" className="btn btn-secondary" onClick={board.reload}>
          Refresh
        </button>
      </div>
      {board.data.items.length === 0 ? (
        <EmptyState icon="🏆" title="No players yet">
          When people join and find checkpoints, they will appear here.
        </EmptyState>
      ) : (
        <div className="card" style={{ padding: 0 }}>
          {board.data.items.map((p) => (
            <div className={`leader-row${p.isMe ? " me" : ""}`} key={p.id}>
              <span className="rank-badge">{p.rank}</span>
              <Avatar person={p} size={36} />
              <div style={{ flex: 1 }}>
                <strong>{p.displayName}</strong> {p.isMe ? <span className="badge badge-neutral">You</span> : null}
                <div className="muted small">
                  {p.found} of {board.data!.total} found{p.lastFoundAt ? ` · last ${timeAgo(p.lastFoundAt)}` : ""}
                </div>
              </div>
              <strong>{p.points} pts</strong>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// File: web/src/components/hunts/Leaderboard.tsx
// End of file