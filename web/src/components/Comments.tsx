/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/Comments.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The comment section under a mark: read comments, write a new one, reply to a comment, delete comments, and report a comment.
 *
 * DETAILED EXPLANATION:
 *   - Top-level comments load newest first, 10 at a time ("Load more"). A comment with replies shows "View N replies"; replies load when asked
 *     and go ONE level deep (a reply cannot be replied to).
 *   - Who can delete: the author of a comment, and the owner of the mark (they can remove anything under their mark). Everyone else can "Report".
 *   - Signed-out visitors can read but are asked to sign in to write.
 *   - The server checks that the viewer may see the mark, hides comments of people who blocked the viewer (and the reverse), and (when AI is
 *     switched on) screens new comments against the community rules; a rejected comment shows the server's message.
 *   - After any change the parent is told (`onChanged`) so it can refresh the mark's comment count.
 *
 * CONNECTS TO: lib/endpoints.ts (socialApi), components/ReportDialog.tsx, components/ui.tsx, lib/auth.tsx.
 *
 * AI NOTE: Comment text is shown as plain text only.
 */
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { describeError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { socialApi, type CommentItem } from "../lib/endpoints";
import { timeAgo } from "../lib/format";
import ReportDialog from "./ReportDialog";
import { Avatar, LoadMore, Notice } from "./ui";
import "../styles/marks.css";

export default function Comments({ markId, markIsMine, onChanged }: { markId: string; markIsMine: boolean; onChanged?: () => void }) {
  const { status } = useAuth();
  const [items, setItems] = useState<CommentItem[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [posting, setPosting] = useState(false);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [replyText, setReplyText] = useState("");
  const [replies, setReplies] = useState<Record<string, CommentItem[]>>({});
  const [reportId, setReportId] = useState<string | null>(null);

  async function load(cursor?: string) {
    setLoading(true);
    try {
      const page = await socialApi.comments(markId, { limit: 10, ...(cursor ? { cursor } : {}) });
      setItems((previous) => (cursor ? [...previous, ...page.items] : page.items));
      setNext(page.nextCursor);
      setError(null);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [markId]);

  async function loadReplies(parentId: string) {
    try {
      const page = await socialApi.comments(markId, { parentId, limit: 20 });
      setReplies((previous) => ({ ...previous, [parentId]: page.items }));
    } catch (err) {
      setError(describeError(err));
    }
  }

  async function post(event: FormEvent<HTMLFormElement>, parentId?: string) {
    event.preventDefault();
    const body = (parentId ? replyText : text).trim();
    if (!body) return;
    setPosting(true);
    setError(null);
    try {
      await socialApi.addComment(markId, body, parentId);
      if (parentId) {
        setReplyText("");
        setReplyTo(null);
        await loadReplies(parentId);
      } else {
        setText("");
      }
      await load();
      onChanged?.();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setPosting(false);
    }
  }

  async function remove(id: string) {
    if (!window.confirm("Delete this comment?")) return;
    try {
      await socialApi.deleteComment(id);
      await load();
      onChanged?.();
    } catch (err) {
      setError(describeError(err));
    }
  }

  function renderComment(c: CommentItem, isReply: boolean) {
    return (
      <div className={`comment${isReply ? " comment-reply" : ""}`} key={c.id}>
        <Avatar person={c.author} size={isReply ? 28 : 36} />
        <div className="comment-main">
          <div>
            <Link to={`/u/${c.author.username}`}>
              <strong>{c.author.displayName}</strong>
            </Link>{" "}
            <span className="muted small">{timeAgo(c.createdAt)}</span>
          </div>
          <p className="pre-wrap" style={{ margin: "2px 0 6px" }}>
            {c.body}
          </p>
          <div className="row small">
            {status === "authenticated" && !isReply ? (
              <button type="button" className="link-btn" onClick={() => setReplyTo(replyTo === c.id ? null : c.id)}>
                Reply
              </button>
            ) : null}
            {!isReply && c.replyCount > 0 && !replies[c.id] ? (
              <button type="button" className="link-btn" onClick={() => void loadReplies(c.id)}>
                View {c.replyCount} repl{c.replyCount === 1 ? "y" : "ies"}
              </button>
            ) : null}
            {c.isMine || markIsMine ? (
              <button type="button" className="link-btn" onClick={() => void remove(c.id)}>
                Delete
              </button>
            ) : null}
            {!c.isMine && status === "authenticated" ? (
              <button type="button" className="link-btn" onClick={() => setReportId(c.id)}>
                Report
              </button>
            ) : null}
          </div>

          {replyTo === c.id ? (
            <form className="row" onSubmit={(e) => void post(e, c.id)}>
              <input type="text" className="grow" maxLength={1000} value={replyText} onChange={(e) => setReplyText(e.target.value)} placeholder="Write a reply..." autoFocus />
              <button type="submit" className="btn btn-primary" disabled={posting || !replyText.trim()}>
                Reply
              </button>
            </form>
          ) : null}

          {replies[c.id]?.map((r) => renderComment(r, true))}
        </div>
      </div>
    );
  }

  return (
    <section className="stack" aria-label="Comments">
      <h2 style={{ margin: 0 }}>Comments</h2>
      {error ? <Notice kind="error">{error}</Notice> : null}

      {status === "authenticated" ? (
        <form className="row" onSubmit={(e) => void post(e)}>
          <input type="text" className="grow" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a comment..." />
          <button type="submit" className="btn btn-primary" disabled={posting || !text.trim()}>
            {posting ? "Posting..." : "Post"}
          </button>
        </form>
      ) : (
        <p className="muted">
          <Link to="/login">Sign in</Link> to join the conversation.
        </p>
      )}

      {items.length === 0 && !loading ? <p className="muted">No comments yet. Be the first!</p> : null}
      {items.map((c) => renderComment(c, false))}
      <LoadMore hasMore={next !== null} loading={loading} onClick={() => void load(next ?? undefined)} />

      {reportId ? <ReportDialog open onClose={() => setReportId(null)} targetType="comment" targetId={reportId} /> : null}
    </section>
  );
}

// File: web/src/components/Comments.tsx
// End of file