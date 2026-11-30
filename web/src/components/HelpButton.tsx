/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/HelpButton.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The always-reachable "I am lost / I need help" button of the website (a floating button in the bottom corner for signed-in users) and the
 *   whole help flow behind it.
 *
 * DETAILED EXPLANATION:
 *   1. The button opens a window that ALWAYS shows the emergency numbers first (999 and 112 are tappable "call" links). This app does not
 *      replace the emergency services; for a serious emergency the person should call first.
 *   2. COMPOSE: the person chooses what is happening (lost, directions, medical, safety) and may add a short message. "Send alert" reads the GPS
 *      location (the browser asks permission), then the server alerts the person's emergency contacts and nearby people who switched on helper mode.
 *      "Help me stay calm" shows calm, safe steps (fixed steps from the server, plus optional AI guidance that never replaces them).
 *   3. ACTIVE ALERT: shows how many contacts and helpers were alerted, advice, contacts that only have a phone number (with call / SMS links),
 *      the people who offered help (name, message, minutes away) with an "Accept" button (accepting lets that helper see the EXACT location),
 *      and the buttons "I am safe now" (ends the alert) and "Cancel alert". The window refreshes every 10 seconds.
 *   4. LIVE LOCATION: while an alert is open the position is refreshed every 20 seconds (even if the window is closed) so helpers can find the person.
 *      This stops the moment the alert ends. On page reload the button checks for an open alert and resumes.
 *   PRIVACY: the position is read only when the person sends an alert or while an alert is open; it is sent only to our server.
 *
 * CONNECTS TO: lib/endpoints.ts (helpApi, aiApi), lib/hooks.ts (getBrowserPosition, useInterval), components/ui.tsx (Modal, Notice).
 *
 * AI NOTE: Keep the emergency numbers visible in every state of this window. Never remove the "call 999 / 112" prompt for medical alerts.
 */
import { useEffect, useState } from "react";
import { ApiError, describeError } from "../lib/api";
import {
  aiApi,
  helpApi,
  type CreateHelpResult,
  type EmergencyNumber,
  type HelpKind,
  type HelpRequestView,
  type HelpResponseItem,
  type LostHelpResult,
} from "../lib/endpoints";
import { getBrowserPosition, useInterval } from "../lib/hooks";
import { timeAgo } from "../lib/format";
import { Modal, Notice } from "./ui";

const KINDS: Array<{ kind: HelpKind; icon: string; title: string; text: string }> = [
  { kind: "lost", icon: "🧭", title: "I am lost", text: "I do not know where I am or how to get back." },
  { kind: "directions", icon: "🗺️", title: "I need directions", text: "I am safe but need someone to guide me." },
  { kind: "medical", icon: "🚑", title: "Medical help", text: "Someone is hurt or unwell." },
  { kind: "safety", icon: "🛡️", title: "I feel unsafe", text: "I am worried about my safety." },
];

const FALLBACK_NUMBERS: EmergencyNumber[] = [
  { label: "Police and general emergency", number: "999" },
  { label: "General emergency (any mobile network)", number: "112" },
  { label: "Kenya Red Cross emergency line", number: "1199" },
];

function guessTimeOfDay(): "day" | "dusk" | "night" {
  const hour = new Date().getHours();
  if (hour >= 7 && hour < 18) return "day";
  if (hour >= 18 && hour < 20) return "dusk";
  return "night";
}

interface Detail {
  request: HelpRequestView;
  responses: HelpResponseItem[];
  emergencyNumbers: EmergencyNumber[];
}

export default function HelpButton() {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<HelpKind>("lost");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CreateHelpResult | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [calm, setCalm] = useState<LostHelpResult | null>(null);
  const [calmBusy, setCalmBusy] = useState(false);

  /** Looks for an alert that is still open (after a page reload) so live location sharing resumes. */
  useEffect(() => {
    let cancelled = false;
    helpApi
      .mine()
      .then(({ items }) => {
        const current = items.find((r) => r.status === "open" || r.status === "acknowledged");
        if (!cancelled && current) setActiveId(current.id);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  async function refreshDetail(id: string) {
    try {
      const next = await helpApi.get(id);
      setDetail(next);
      if (next.request.status === "resolved" || next.request.status === "cancelled") {
        setActiveId(null);
        setDetail(null);
        setResult(null);
      }
    } catch {
      // Keep showing the last known state.
    }
  }

  useEffect(() => {
    if (open && activeId) void refreshDetail(activeId);
  }, [open, activeId]);

  useInterval(() => {
    if (activeId) void refreshDetail(activeId);
  }, open && activeId ? 10_000 : null);

  useInterval(() => {
    if (!activeId) return;
    getBrowserPosition()
      .then((pos) => helpApi.updateLocation(activeId, { lat: pos.lat, lng: pos.lng, accuracy: pos.accuracy }))
      .catch(() => undefined);
  }, activeId ? 20_000 : null);

  async function sendAlert() {
    setError(null);
    setBusy(true);
    try {
      const pos = await getBrowserPosition();
      const created = await helpApi.create({
        kind,
        ...(message.trim() ? { message: message.trim() } : {}),
        location: { lat: pos.lat, lng: pos.lng, accuracy: pos.accuracy },
      });
      setResult(created);
      setActiveId(created.request.id);
    } catch (err) {
      if (err instanceof ApiError && err.code === "request_already_open") {
        const existing = (err.details as { requestId?: string } | undefined)?.requestId;
        if (existing) setActiveId(existing);
      }
      setError(err instanceof Error ? describeError(err) : "The alert could not be sent. If it is urgent, call 999 or 112.");
    } finally {
      setBusy(false);
    }
  }

  async function stayCalm() {
    setCalmBusy(true);
    setError(null);
    try {
      setCalm(
        await aiApi.lostHelp({
          situation: message.trim() || "I feel lost and need help staying calm and getting oriented.",
          timeOfDay: guessTimeOfDay(),
          injured: kind === "medical",
        }),
      );
    } catch (err) {
      setError(describeError(err));
    } finally {
      setCalmBusy(false);
    }
  }

  async function endAlert(how: "resolve" | "cancel") {
    if (!activeId) return;
    setBusy(true);
    try {
      if (how === "resolve") await helpApi.resolve(activeId);
      else await helpApi.cancel(activeId);
      setActiveId(null);
      setDetail(null);
      setResult(null);
      setCalm(null);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function accept(responderId: string) {
    if (!activeId) return;
    try {
      await helpApi.acceptResponder(activeId, responderId);
      await refreshDetail(activeId);
    } catch (err) {
      setError(describeError(err));
    }
  }

  const numbers = detail?.emergencyNumbers ?? result?.emergencyNumbers ?? calm?.emergencyNumbers ?? FALLBACK_NUMBERS;
  const active = activeId !== null;

  return (
    <>
      <button type="button" className={`help-fab${active ? " help-fab-active" : ""}`} onClick={() => setOpen(true)} aria-label="I am lost or need help">
        🆘 <span>{active ? "Alert active" : "I am lost"}</span>
      </button>

      <Modal open={open} title={active ? "Your alert is active" : "Get help"} onClose={() => setOpen(false)} wide>
        <div className="stack">
          <div className="help-numbers">
            <strong>In a serious emergency call first:</strong>
            <div className="row">
              {numbers.map((n) => (
                <a key={n.number} className="btn btn-danger" href={`tel:${n.number}`} title={n.label}>
                  📞 {n.number}
                </a>
              ))}
            </div>
            <span className="muted small">This app does not replace the emergency services.</span>
          </div>

          {error ? <Notice kind="error">{error}</Notice> : null}

          {!active ? (
            <>
              <div className="help-grid" role="radiogroup" aria-label="What is happening?">
                {KINDS.map((k) => (
                  <button
                    key={k.kind}
                    type="button"
                    role="radio"
                    aria-checked={kind === k.kind}
                    className={`help-kind${kind === k.kind ? " selected" : ""}`}
                    onClick={() => setKind(k.kind)}
                  >
                    <span className="help-kind-icon" aria-hidden="true">
                      {k.icon}
                    </span>
                    <strong>{k.title}</strong>
                    <span className="muted small">{k.text}</span>
                  </button>
                ))}
              </div>

              <div className="field">
                <label htmlFor="help-message">Short message (optional)</label>
                <textarea
                  id="help-message"
                  rows={2}
                  maxLength={500}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="For example: near a river, a white fence on my left."
                />
              </div>

              <div className="row">
                <button type="button" className="btn btn-danger" onClick={() => void sendAlert()} disabled={busy}>
                  {busy ? "Finding your location..." : "Send alert"}
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => void stayCalm()} disabled={calmBusy}>
                  {calmBusy ? "One moment..." : "Help me stay calm"}
                </button>
              </div>
              <p className="muted small">
                Your location is sent to your emergency contacts and to nearby people who chose to be helpers. They see only an approximate position
                until you accept them.
              </p>
            </>
          ) : (
            <>
              {detail ? (
                <div className="stack">
                  <Notice kind={detail.request.status === "acknowledged" ? "ok" : "warn"}>
                    {detail.request.status === "acknowledged" ? "Someone has offered to help." : "Your alert is open. Waiting for responses."} Sent{" "}
                    {timeAgo(detail.request.createdAt)}.
                  </Notice>
                  {result ? (
                    <p>
                      Alerted <strong>{result.notified.contacts}</strong> emergency contact(s) and <strong>{result.notified.helpers}</strong> nearby helper(s).
                    </p>
                  ) : null}
                  {result?.advice?.length ? (
                    <ul className="help-list">
                      {result.advice.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  ) : null}
                  {result?.contactsToReach?.length ? (
                    <div className="stack">
                      <strong>Contact these people directly:</strong>
                      {result.contactsToReach.map((c) => (
                        <div className="row" key={c.phone}>
                          <span>{c.name}</span>
                          <a className="btn btn-secondary" href={`tel:${c.phone}`}>
                            📞 Call
                          </a>
                          <a className="btn btn-secondary" href={`sms:${c.phone}`}>
                            💬 SMS
                          </a>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  <strong>People who offered help</strong>
                  {detail.responses.length === 0 ? <p className="muted">No offers yet. Keep this window open or stay where you are if it is safe.</p> : null}
                  {detail.responses.map((r) => (
                    <div className="card help-response" key={r.responderId}>
                      <div>
                        <strong>{r.displayName}</strong> {r.medicalTrained ? <span className="badge badge-ok">First aid trained</span> : null}
                        <p className="muted small">
                          {r.message ?? "Offered to help."} {r.etaMinutes !== null ? `About ${r.etaMinutes} min away.` : ""}
                        </p>
                      </div>
                      {r.accepted ? (
                        <span className="badge badge-ok">Accepted: sees your exact location</span>
                      ) : (
                        <button type="button" className="btn btn-primary" onClick={() => void accept(r.responderId)}>
                          Accept
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="muted">Loading your alert...</p>
              )}
              <div className="row">
                <button type="button" className="btn btn-primary" onClick={() => void endAlert("resolve")} disabled={busy}>
                  ✅ I am safe now
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => void endAlert("cancel")} disabled={busy}>
                  Cancel alert
                </button>
              </div>
              <p className="muted small">Your position is refreshed every 20 seconds while the alert is open, even if you close this window.</p>
            </>
          )}

          {calm ? (
            <div className="card">
              <strong>Stay calm</strong>
              <ul className="help-list">
                {calm.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ul>
              {calm.aiGuidance ? <p className="pre-wrap">{calm.aiGuidance}</p> : null}
            </div>
          ) : null}
        </div>
      </Modal>
    </>
  );
}

// File: web/src/components/HelpButton.tsx
// End of file