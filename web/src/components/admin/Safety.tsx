/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/admin/Safety.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The admin "Safety alerts" section: review the "I am lost" alerts members sent, to spot abuse, follow up on real emergencies, and check that the system works.
 *
 * DETAILED EXPLANATION:
 *   - LIST: recent alerts, filterable by state (open, acknowledged, resolved, cancelled). Each row shows the kind (lost, directions, medical, safety), the state, who sent it (@username),
 *     how many contacts and helpers were alerted, how many people responded, when, and an ROUNDED area (about 1 km), not the exact spot.
 *   - DETAILS: "Open details" first asks for CONFIRMATION, because seeing the exact location of a person who asked for help is sensitive. After confirming, the exact position (on a map),
 *     the person's message, any hunt involved and the responders are shown. EVERY such view is written to the audit log with the admin's name.
 *   - This section is for safety review only. Admins cannot contact the person from here; real emergencies are handled by the emergency services (999 / 112) and the person's contacts.
 *
 * CONNECTS TO: lib/endpoints.ts (adminApi.helpRequests / helpRequest), components/MapView.tsx, components/ui.tsx.
 *
 * AI NOTE: Never preload the detail endpoint (it writes an audit entry). Only call it after the admin confirms.
 */
import { useEffect, useState } from "react";
import { describeError } from "../../lib/api";
import { adminApi, type HelpKind } from "../../lib/endpoints";
import { timeAgo } from "../../lib/format";
import { useAsync } from "../../lib/hooks";
import MapView from "../MapView";
import { EmptyState, Modal, Notice, Spinner, Tabs } from "../ui";
import "../../styles/admin.css";

type StatusTab = "all" | "open" | "acknowledged" | "resolved" | "cancelled";
const KIND_ICON: Record<string, string> = { lost: "🧭", directions: "🗺️", medical: "🚑", safety: "🛡️" };

interface HelpDetail {
  id: string;
  kind: HelpKind;
  message: string | null;
  status: string;
  requester: string;
  huntId: string | null;
  notifiedContacts: number;
  notifiedHelpers: number;
  location: { lat: number; lng: number };
  accuracyM: number | null;
  createdAt: string;
  resolvedAt: string | null;
}

function DetailModal({ id, onClose }: { id: string; onClose: () => void }) {
  const [confirmed, setConfirmed] = useState(false);
  const [data, setData] = useState<Awaited<ReturnType<typeof adminApi.helpRequest>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!confirmed) return;
    let cancelled = false;
    setLoading(true);
    adminApi
      .helpRequest(id)
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(describeError(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [confirmed, id]);

  const r = data ? (data.request as unknown as HelpDetail) : null;

  return (
    <Modal open title="Safety alert" onClose={onClose} wide>
      {!confirmed ? (
        <div className="stack">
          <Notice kind="warn">You are about to see the EXACT location of a person who asked for help. This view is recorded in the audit log with your name. Continue only if you have a safety reason.</Notice>
          <div className="row">
            <button type="button" className="btn btn-primary" onClick={() => setConfirmed(true)}>
              I understand, open details
            </button>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      {loading ? <Spinner label="Opening..." /> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
      {r && data ? (
        <div className="stack">
          <div className="row">
            <span style={{ fontSize: "1.6rem" }}>{KIND_ICON[r.kind] ?? "🆘"}</span>
            <strong>
              {r.kind} · {r.status}
            </strong>
            <span className="muted small">
              from @{r.requester} · {timeAgo(r.createdAt)}
            </span>
          </div>
          {r.message ? <p className="pre-wrap" style={{ margin: 0 }}>“{r.message}”</p> : null}
          <MapView height={260} center={r.location} zoom={15} pins={[{ id: r.id, lat: r.location.lat, lng: r.location.lng, title: `@${r.requester}`, emoji: "🆘" }]} fit />
          <ul className="fact-list">
            <li>
              <span className="muted">Contacts alerted</span>
              <strong>{r.notifiedContacts}</strong>
            </li>
            <li>
              <span className="muted">Helpers alerted</span>
              <strong>{r.notifiedHelpers}</strong>
            </li>
            <li>
              <span className="muted">GPS accuracy</span>
              <strong>{r.accuracyM !== null ? `${Math.round(r.accuracyM)} m` : "unknown"}</strong>
            </li>
            {r.huntId ? (
              <li>
                <span className="muted">During a hunt</span>
                <strong>yes</strong>
              </li>
            ) : null}
          </ul>
          <strong>Responders</strong>
          {data.responses.length === 0 ? <span className="muted">Nobody responded.</span> : null}
          {data.responses.map((x, i) => (
            <div className="small" key={i}>
              <strong>@{x.username}</strong> {x.accepted ? "(accepted)" : ""}: {x.message ?? "offered to help"}
              {x.etaMinutes !== null ? ` · ${x.etaMinutes} min away` : ""} · {timeAgo(x.at)}
            </div>
          ))}
        </div>
      ) : null}
    </Modal>
  );
}

export default function Safety() {
  const [tab, setTab] = useState<StatusTab>("all");
  const list = useAsync(() => adminApi.helpRequests({ limit: 40, ...(tab !== "all" ? { status: tab } : {}) }), [tab]);
  const [selected, setSelected] = useState<string | null>(null);

  return (
    <div className="stack">
      <Tabs<StatusTab>
        tabs={[
          { id: "all", label: "All" },
          { id: "open", label: "Open" },
          { id: "acknowledged", label: "Answered" },
          { id: "resolved", label: "Resolved" },
          { id: "cancelled", label: "Cancelled" },
        ]}
        active={tab}
        onChange={setTab}
      />
      <p className="muted small" style={{ margin: 0 }}>Locations here are rounded to about 1 km. Exact positions open only after a confirmation and are logged.</p>

      {list.error ? <Notice kind="error">{list.error}</Notice> : null}
      {list.loading && !list.data ? <Spinner label="Loading alerts..." /> : null}
      {list.data && list.data.items.length === 0 ? (
        <EmptyState icon="🛟" title="No alerts">
          When members use the "I am lost" button, the alerts appear here for safety review.
        </EmptyState>
      ) : null}

      {list.data?.items.map((a) => (
        <div className="card row" key={a.id}>
          <span style={{ fontSize: "1.6rem" }}>{KIND_ICON[a.kind] ?? "🆘"}</span>
          <div style={{ flex: 1, minWidth: 220 }}>
            <strong>
              {a.kind} · {a.status}
            </strong>
            <div className="muted small">
              @{a.requester} · {timeAgo(a.createdAt)} · near {a.approximateLocation.lat.toFixed(2)}, {a.approximateLocation.lng.toFixed(2)}
            </div>
            <div className="muted small">
              {a.notifiedContacts} contacts and {a.notifiedHelpers} helpers alerted · {a.responses} response(s)
            </div>
          </div>
          <button type="button" className="btn btn-secondary" onClick={() => setSelected(a.id)}>
            Open details
          </button>
        </div>
      ))}

      {selected ? <DetailModal id={selected} onClose={() => setSelected(null)} /> : null}
    </div>
  );
}

// File: web/src/components/admin/Safety.tsx
// End of file