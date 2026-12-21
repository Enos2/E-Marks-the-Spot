/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/admin/BusinessImagesPanel.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The moderators' queue of business pictures waiting for approval (shown under the listings in Admin, Businesses).
 *
 * DETAILED EXPLANATION:
 *   Each waiting picture is shown large enough to judge, with the business name, whether it is a logo or a photo, and the owner's username (moderators only). Approve makes it public (only while its listing
 *   is public); Reject asks for a short reason, deletes the picture and tells the owner; "Approve all for this business" clears every waiting picture of one listing after you have looked at them.
 *   Look at every picture before approving: pictures are the part of a listing most open to abuse. Needs the content.moderate permission; every decision is audited.
 *
 * CONNECTS TO: lib/business-images-api.ts (adminBusinessImagesApi), components/ui.tsx, styles/admin.css.
 */
import { useState } from "react";
import { describeError } from "../../lib/api";
import { adminBusinessImagesApi, type PendingImage } from "../../lib/business-images-api";
import { formatDateTime } from "../../lib/format";
import { useAsync } from "../../lib/hooks";
import { Notice, Spinner } from "../ui";
import "../../styles/admin.css";

export default function BusinessImagesPanel() {
  const pending = useAsync(() => adminBusinessImagesApi.pending(), []);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function act(key: string, action: () => Promise<unknown>, done: string) {
    setBusy(key);
    setError(null);
    setMessage(null);
    try {
      await action();
      setMessage(done);
      pending.reload();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }

  function reject(image: PendingImage) {
    const reason = window.prompt("Why is this picture not approved? The owner will see this.", "Not suitable for a business listing");
    if (reason && reason.trim().length >= 3) void act(`r-${image.id}`, () => adminBusinessImagesApi.review(image.id, { decision: "reject", reason: reason.trim() }), "Picture rejected.");
  }

  const items = pending.data?.items ?? [];
  const businessIds = [...new Set(items.map((i) => i.businessId))];

  return (
    <div className="stack">
      <h2 className="section-title" style={{ margin: "24px 0 0" }}>Business pictures waiting</h2>
      {message ? <Notice kind="ok">{message}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
      {pending.loading && !pending.data ? <Spinner label="Loading pictures..." /> : null}
      {pending.data && items.length === 0 ? <Notice kind="info">No pictures waiting.</Notice> : null}

      {businessIds.map((businessId) => {
        const group = items.filter((i) => i.businessId === businessId);
        return (
          <div className="card stack" key={businessId}>
            <div className="spread">
              <div>
                <strong>{group[0]!.businessName}</strong> <span className="muted small">owner @{group[0]!.ownerUsername}</span>
              </div>
              <button type="button" className="btn btn-secondary" disabled={busy !== null} onClick={() => void act(`all-${businessId}`, () => adminBusinessImagesApi.approveAll(businessId), "All pictures of this business approved.")}>
                Approve all {group.length}
              </button>
            </div>
            <div className="cards-grid">
              {group.map((image) => (
                <div className="stack" style={{ gap: 6 }} key={image.id}>
                  <img src={image.url} alt={`${image.kind} of ${image.businessName}`} style={{ width: "100%", borderRadius: 10, maxHeight: 220, objectFit: "cover" }} />
                  <span className="muted small">
                    {image.kind === "logo" ? "Logo" : "Photo"} · {formatDateTime(image.createdAt)}
                  </span>
                  <div className="row">
                    <button type="button" className="btn btn-primary" disabled={busy !== null} onClick={() => void act(`a-${image.id}`, () => adminBusinessImagesApi.review(image.id, { decision: "approve" }), "Picture approved.")}>
                      Approve
                    </button>
                    <button type="button" className="btn btn-danger" disabled={busy !== null} onClick={() => reject(image)}>
                      Reject
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// File: web/src/components/admin/BusinessImagesPanel.tsx
// End of file