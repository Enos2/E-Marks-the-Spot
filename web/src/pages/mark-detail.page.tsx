/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/mark-detail.page.tsx
 * STATUS: UPDATED FILE - adds the "Save to collection" button (for every signed-in visitor) and its window.
 *
 * PURPOSE:
 *   The page of one mark (/marks/:id): everything about it, and everything a visitor or the owner can do with it.
 *
 * DETAILED EXPLANATION:
 *   FOR EVERYONE WHO MAY SEE THE MARK: the photo gallery, story, map (a pin, or an approximate circle when the owner hid the location), the footstep
 *   trail when the owner shared it, like, comments and replies, and "similar marks". A mark the viewer may not see simply shows "not found"
 *   (the server never reveals that a private mark exists).
 *   FOR SIGNED-IN VISITORS: Like, Reshare (public marks of other people), Save to collection (the mark goes into one or more of their collections; this never changes who can
 *   see the mark), and Report.
 *   FOR THE OWNER: Edit (a window with the whole form plus photo add/remove), Share links, "Write my story" (the AI turns the mark into a diary entry, a
 *   social post or a short story, using only this mark's own details and never a hidden place name), and Delete (moves it to the trash for 30 days).
 *   A notice can arrive from the create page (for example "these photos could not be uploaded").
 *   The page is public (access "public"): visitors without an account can open public marks and shared-by-owner marks.
 *
 * CONNECTS TO: components/MarkBody.tsx, Comments.tsx, MarkForm.tsx, PhotoTools.tsx, ShareDialog.tsx, ReportDialog.tsx, MarkCard.tsx, AddToCollection.tsx; lib/endpoints.ts.
 *
 * AI NOTE: Keep the owner-only buttons behind mark.isMine (the server enforces it too). Never show coordinates for approximate locations.
 */
import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import AddToCollection from "../components/AddToCollection";
import Comments from "../components/Comments";
import MarkBody from "../components/MarkBody";
import MarkCard from "../components/MarkCard";
import MarkForm, { buildUpdateInput, valuesFromMark, type MarkFormValues } from "../components/MarkForm";
import { PhotoManager } from "../components/PhotoTools";
import ReportDialog from "../components/ReportDialog";
import ShareDialog from "../components/ShareDialog";
import { EmptyState, Modal, Notice, Spinner } from "../components/ui";
import { describeError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { aiApi, marksApi, recommendationsApi, socialApi, type MediaItem, type PublicMark } from "../lib/endpoints";
import { useAsync } from "../lib/hooks";
import type { PageRoute } from "../lib/page-registry";
import "../styles/marks.css";

export const route: PageRoute = { path: "/marks/:id", access: "public", title: "Mark" };

function SimilarMarks({ id }: { id: string }) {
  const similar = useAsync(() => recommendationsApi.similar(id, 6), [id]);
  if (!similar.data || similar.data.items.length === 0) return null;
  return (
    <section>
      <h2 className="section-title">You may also like</h2>
      <div className="cards-grid">
        {similar.data.items.map((m) => (
          <MarkCard key={m.id} mark={m} />
        ))}
      </div>
    </section>
  );
}

export default function MarkDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { status } = useAuth();
  const startNotice = (location.state as { notice?: string } | null)?.notice;

  const [mark, setMark] = useState<PublicMark | null>(null);
  const [trail, setTrail] = useState<Array<[number, number]> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [editOpen, setEditOpen] = useState(false);
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);
  const [storyOpen, setStoryOpen] = useState(false);
  const [storyStyle, setStoryStyle] = useState<"diary" | "social_post" | "short_story">("diary");
  const [storyText, setStoryText] = useState<string | null>(null);
  const [storyBusy, setStoryBusy] = useState(false);
  const [storyError, setStoryError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const { mark: loaded } = await marksApi.get(id);
      setMark(loaded);
      setError(null);
      if (loaded.trail.available) {
        try {
          const result = await marksApi.trail(id);
          setTrail(result.trail.coordinates.map(([lng, lat]): [number, number] => [lat, lng]));
        } catch {
          setTrail(null);
        }
      } else {
        setTrail(null);
      }
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  if (loading && !mark) return <Spinner label="Opening this mark..." />;
  if (error || !mark) {
    return (
      <EmptyState
        icon="🔎"
        title="Mark not found"
        action={
          <Link to="/" className="btn btn-primary">
            Back to Home
          </Link>
        }
      >
        {error ?? "It may be private, or it may have been removed."}
      </EmptyState>
    );
  }

  const signedIn = status === "authenticated";

  async function toggleLike() {
    if (!mark) return;
    const wasLiked = mark.likedByMe;
    try {
      const result = wasLiked ? await socialApi.unlike(mark.id) : await socialApi.like(mark.id);
      setMark({ ...mark, likedByMe: result.liked, stats: { ...mark.stats, likes: result.likes } });
    } catch (err) {
      setMessage(describeError(err));
    }
  }

  async function reshare() {
    if (!mark) return;
    try {
      const result = await socialApi.reshare(mark.id);
      setMark({ ...mark, stats: { ...mark.stats, reshares: result.reshares } });
      setMessage("Reshared to your followers.");
    } catch (err) {
      setMessage(describeError(err));
    }
  }

  async function saveEdit(values: MarkFormValues) {
    if (!mark) return;
    setEditError(null);
    setEditBusy(true);
    try {
      const result = await marksApi.update(mark.id, buildUpdateInput(values));
      setMark(result.mark);
      setEditOpen(false);
      void load();
    } catch (err) {
      setEditError(describeError(err));
    } finally {
      setEditBusy(false);
    }
  }

  async function moveToTrash() {
    if (!mark || !window.confirm("Move this mark to the trash? You can restore it within 30 days.")) return;
    try {
      await marksApi.remove(mark.id);
      navigate("/my-marks", { replace: true });
    } catch (err) {
      setMessage(describeError(err));
    }
  }

  async function writeStory() {
    if (!mark) return;
    setStoryBusy(true);
    setStoryError(null);
    try {
      setStoryText((await aiApi.markStory(mark.id, { style: storyStyle, length: "short" })).text);
    } catch (err) {
      setStoryError(describeError(err));
    } finally {
      setStoryBusy(false);
    }
  }

  function updateMedia(media: MediaItem[]) {
    setMark((previous) => (previous ? { ...previous, media } : previous));
  }

  return (
    <div className="stack">
      {startNotice ? <Notice kind="warn">{startNotice}</Notice> : null}
      {message ? <Notice kind="info">{message}</Notice> : null}

      <MarkBody mark={mark} trailPoints={trail} />

      <div className="action-bar">
        <button type="button" className="btn btn-secondary" onClick={() => void toggleLike()} disabled={!signedIn}>
          {mark.likedByMe ? "❤️" : "🤍"} {mark.stats.likes}
        </button>
        <span className="muted">💬 {mark.stats.comments}</span>
        <span className="muted">🔁 {mark.stats.reshares}</span>
        {signedIn ? (
          <button type="button" className="btn btn-secondary" onClick={() => setSaveOpen(true)}>
            📁 Save to collection
          </button>
        ) : null}
        {signedIn && !mark.isMine && mark.visibility === "public" ? (
          <button type="button" className="btn btn-secondary" onClick={() => void reshare()}>
            🔁 Reshare
          </button>
        ) : null}
        {signedIn && !mark.isMine ? (
          <button type="button" className="btn btn-ghost" onClick={() => setReportOpen(true)}>
            🚩 Report
          </button>
        ) : null}
        {mark.isMine ? (
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setEditOpen(true)}>
              ✏️ Edit
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setShareOpen(true)}>
              🔗 Share
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setStoryOpen(true)}>
              ✨ Write my story
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => void moveToTrash()}>
              🗑️ Delete
            </button>
          </>
        ) : null}
      </div>

      <Comments markId={mark.id} markIsMine={mark.isMine} onChanged={() => void load()} />
      {signedIn ? <SimilarMarks id={mark.id} /> : null}

      <Modal open={editOpen} title="Edit mark" onClose={() => setEditOpen(false)} wide>
        <MarkForm
          initial={valuesFromMark(mark)}
          busy={editBusy}
          error={editError}
          submitLabel="Save changes"
          onSubmit={(values) => void saveEdit(values)}
          trailAvailable={mark.trail.available}
        >
          <PhotoManager markId={mark.id} media={mark.media} max={10} onChange={updateMedia} />
        </MarkForm>
      </Modal>

      <ShareDialog open={shareOpen} onClose={() => setShareOpen(false)} markId={mark.id} />
      <ReportDialog open={reportOpen} onClose={() => setReportOpen(false)} targetType="mark" targetId={mark.id} />
      {signedIn ? <AddToCollection open={saveOpen} markId={mark.id} onClose={() => setSaveOpen(false)} onSaved={() => setMessage("Collections updated.")} /> : null}

      <Modal open={storyOpen} title="Write my story" onClose={() => setStoryOpen(false)}>
        <div className="stack">
          <p className="muted">The AI writes from the details of this mark only. It does not see your exact location.</p>
          {storyError ? <Notice kind="error">{storyError}</Notice> : null}
          <div className="field">
            <label htmlFor="story-style">Style</label>
            <select id="story-style" value={storyStyle} onChange={(e) => setStoryStyle(e.target.value as typeof storyStyle)}>
              <option value="diary">Diary entry</option>
              <option value="social_post">Social post</option>
              <option value="short_story">Short story</option>
            </select>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => void writeStory()} disabled={storyBusy}>
            {storyBusy ? "Writing..." : "Write it"}
          </button>
          {storyText ? (
            <div className="card">
              <p className="pre-wrap">{storyText}</p>
              <button type="button" className="btn btn-secondary" onClick={() => void navigator.clipboard.writeText(storyText)}>
                Copy text
              </button>
            </div>
          ) : null}
        </div>
      </Modal>
    </div>
  );
}

// File: web/src/pages/mark-detail.page.tsx
// End of file