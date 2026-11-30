/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/ReportDialog.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   A small window for reporting something that breaks the community rules: a mark, a comment, a photo or a person. Moderators review the
 *   reports in the admin panel.
 *
 * DETAILED EXPLANATION:
 *   - The visitor explains why (3 to 1000 characters) and sends it. The server checks that the reporter can actually see what they report,
 *     limits reports to 20 per day, and ignores a duplicate open report of the same thing.
 *   - After sending, the window thanks the visitor and closes. The reporter is not told what happens next, and the person reported is never told
 *     who reported them.
 *   - Reusable: pass targetType ("mark" | "comment" | "media" | "user") and targetId.
 *
 * CONNECTS TO: lib/endpoints.ts (socialApi.report), components/ui.tsx (Modal, Notice).
 *
 * AI NOTE: Do not add a way for the reported person to see who reported them.
 */
import { useState, type FormEvent } from "react";
import { describeError } from "../lib/api";
import { socialApi, type ReportTarget } from "../lib/endpoints";
import { Modal, Notice } from "./ui";

export default function ReportDialog({ open, onClose, targetType, targetId }: { open: boolean; onClose: () => void; targetType: ReportTarget; targetId: string }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  function close() {
    setReason("");
    setError(null);
    setDone(null);
    onClose();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      setDone((await socialApi.report(targetType, targetId, reason.trim())).message);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  const noun = targetType === "user" ? "person" : targetType;
  return (
    <Modal open={open} title={`Report this ${noun}`} onClose={close}>
      {done ? (
        <div className="stack">
          <Notice kind="ok">{done}</Notice>
          <button type="button" className="btn btn-primary" onClick={close}>
            Close
          </button>
        </div>
      ) : (
        <form className="stack" onSubmit={submit} noValidate>
          {error ? <Notice kind="error">{error}</Notice> : null}
          <div className="field">
            <label htmlFor="report-reason">What is wrong?</label>
            <textarea id="report-reason" rows={4} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} required />
            <span className="hint">For example: harassment, spam, a private address or phone number, or something unsafe.</span>
          </div>
          <button type="submit" className="btn btn-danger" disabled={busy || reason.trim().length < 3}>
            {busy ? "Sending..." : "Send report"}
          </button>
        </form>
      )}
    </Modal>
  );
}

// File: web/src/components/ReportDialog.tsx
// End of file