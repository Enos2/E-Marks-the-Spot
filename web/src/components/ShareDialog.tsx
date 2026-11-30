/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/ShareDialog.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The window where the owner of a mark creates, copies and revokes SHARE LINKS. A share link lets anyone who has it see that one mark, even if
 *   the mark is private, without an account.
 *
 * DETAILED EXPLANATION:
 *   - "Create link" asks the server for a new link that expires after 7, 30, 90 or 365 days. The full link is shown ONCE (the server stores only
 *     a hash of it); the owner can copy it right away. A mark can have up to 10 active links.
 *   - The list shows each link's creation date, expiry, number of views and whether it is still active. "Revoke" switches a link off at once.
 *   - PRIVACY: a share link respects the owner's "hide exact location" choice (visitors still see only an approximate area). Deleted or
 *     moderated marks stop working through their links.
 *
 * CONNECTS TO: lib/endpoints.ts (marksApi.createShare / shares / revokeShare), components/ui.tsx, lib/hooks.ts.
 *
 * AI NOTE: Never display an old link again: only the moment of creation knows the secret token.
 */
import { useEffect, useState } from "react";
import { describeError } from "../lib/api";
import { marksApi, type ShareItem, type ShareLink } from "../lib/endpoints";
import { formatDate } from "../lib/format";
import { Modal, Notice } from "./ui";

export default function ShareDialog({ open, onClose, markId }: { open: boolean; onClose: () => void; markId: string }) {
  const [items, setItems] = useState<ShareItem[]>([]);
  const [created, setCreated] = useState<ShareLink | null>(null);
  const [days, setDays] = useState(30);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function load() {
    try {
      setItems((await marksApi.shares(markId)).items);
    } catch (err) {
      setError(describeError(err));
    }
  }

  useEffect(() => {
    if (open) {
      setCreated(null);
      setCopied(false);
      setError(null);
      void load();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, markId]);

  async function create() {
    setError(null);
    setBusy(true);
    try {
      setCreated(await marksApi.createShare(markId, days));
      setCopied(false);
      await load();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(shareId: string) {
    try {
      await marksApi.revokeShare(markId, shareId);
      await load();
    } catch (err) {
      setError(describeError(err));
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setError("Could not copy. Select the link and copy it by hand.");
    }
  }

  return (
    <Modal open={open} title="Share this mark" onClose={onClose} wide>
      <div className="stack">
        <p className="muted">Anyone with the link can see this mark, even though it may be private. You can switch a link off at any time.</p>
        {error ? <Notice kind="error">{error}</Notice> : null}

        <div className="row">
          <div className="field">
            <label htmlFor="share-days">Link works for</label>
            <select id="share-days" value={days} onChange={(e) => setDays(Number(e.target.value))}>
              <option value={7}>7 days</option>
              <option value={30}>30 days</option>
              <option value={90}>90 days</option>
              <option value={365}>1 year</option>
            </select>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => void create()} disabled={busy}>
            {busy ? "Creating..." : "Create link"}
          </button>
        </div>

        {created ? (
          <Notice kind="ok">
            <div className="stack">
              <strong>Your new link (shown only now):</strong>
              <div className="code-box">{created.url}</div>
              <button type="button" className="btn btn-secondary" onClick={() => void copy(created.url)}>
                {copied ? "Copied!" : "Copy link"}
              </button>
            </div>
          </Notice>
        ) : null}

        <strong>Your links</strong>
        {items.length === 0 ? <p className="muted">No links yet.</p> : null}
        {items.map((s) => (
          <div className="card help-response" key={s.id}>
            <div>
              Created {formatDate(s.createdAt)} · expires {formatDate(s.expiresAt)} · {s.views} view{s.views === 1 ? "" : "s"}
              <div>{s.active ? <span className="badge badge-ok">Active</span> : <span className="badge badge-neutral">{s.revokedAt ? "Revoked" : "Expired"}</span>}</div>
            </div>
            {s.active ? (
              <button type="button" className="btn btn-secondary" onClick={() => void revoke(s.id)}>
                Revoke
              </button>
            ) : null}
          </div>
        ))}
      </div>
    </Modal>
  );
}

// File: web/src/components/ShareDialog.tsx
// End of file