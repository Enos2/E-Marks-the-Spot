/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/ConsentBanner.tsx
 * STATUS: UPDATED FILE - shown in English or Kiswahili (the member's chosen language).
 *
 * PURPOSE:
 *   The "We updated our Terms" window: when a signed-in member has not accepted the CURRENT version of the Terms of Use and the Privacy Policy, they must accept before carrying on.
 *
 * DETAILED EXPLANATION:
 *   - It asks the server (once, after sign-in) whether the member accepted the current version. If yes, nothing is shown. If no, a window appears with links to the Terms and the Privacy Policy
 *     (open in a new tab), a button "I agree and continue", and a "Sign out" button for members who do not agree. The window cannot be closed with Escape or by clicking outside it.
 *   - The version is controlled on the server (TERMS_VERSION in server/src/modules/legal/legal.ts). When the texts change materially it is bumped and every member sees this window once.
 *   - If the server cannot be reached, nothing is shown (the member is not blocked by a network problem).
 *   - The window text is translated; the legal pages themselves stay in English until a lawyer approves a translation.
 *
 * CONNECTS TO: lib/launch-api.ts (legalApi), lib/auth.tsx, lib/i18n.tsx, components/ui.tsx (Modal), mounted inside components/Layout.tsx for signed-in members.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { describeError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { legalApi } from "../lib/launch-api";
import { useAsync } from "../lib/hooks";
import { Modal, Notice } from "./ui";

export default function ConsentBanner() {
  const { logout } = useAuth();
  const { t } = useI18n();
  const status = useAsync(() => legalApi.status(), []);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mustAccept = status.data && !status.data.accepted && !accepted;
  if (!mustAccept) return null;

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      await legalApi.accept(status.data?.currentVersion);
      setAccepted(true);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open title={t("We updated our Terms")} onClose={() => undefined}>
      <div className="stack">
        <p style={{ margin: 0 }}>
          {t("To keep using E Marks the Spot, please read and accept our")}{" "}
          <Link to="/terms" target="_blank" rel="noopener noreferrer">
            {t("Terms of Use")}
          </Link>{" "}
          {t("and")}{" "}
          <Link to="/privacy" target="_blank" rel="noopener noreferrer">
            {t("Privacy Policy")}
          </Link>
          .
        </p>
        {error ? <Notice kind="error">{error}</Notice> : null}
        <div className="row">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void accept()}>
            {busy ? t("Saving...") : t("I agree and continue")}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => void logout()}>
            {t("Sign out")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// File: web/src/components/ConsentBanner.tsx
// End of file