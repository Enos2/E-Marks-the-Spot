/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/two-factor.page.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The page (/two-factor-setup) where a person turns on two-factor login with an authenticator app (Google Authenticator, Authy, Microsoft
 *   Authenticator). Admin accounts MUST do this before they can sign in; anyone else can do it from their settings.
 *
 * DETAILED EXPLANATION:
 *   WHO ARRIVES HERE
 *     - an ADMIN who just tried to sign in without 2FA: the sign-in page passes a 10-minute "setup token" in the router state; the page works with
 *       that token (the admin has no session yet);
 *     - a SIGNED-IN member who chose "Turn on two-factor login".
 *     Anyone else is sent to the sign-in page.
 *   STEPS
 *     1. "Start": the server creates a secret and the page shows a QR code (scan it with the authenticator app) and the same secret as text
 *        for manual entry. The secret is not active yet.
 *     2. "Confirm": the person types the first 6-digit code from the app. If it is correct, two-factor is switched on.
 *     3. BACKUP CODES: 8 single-use codes are shown ONCE. They are the way back in if the phone is lost. The page offers "Copy" and "Download".
 *        The person must confirm they saved them before continuing.
 *     4. Finish: admins go to the sign-in page (and sign in with password + code); members return to the home page.
 *   SECURITY: the secret, the codes and the setup token are never stored in the browser (only in this page's memory) and never logged.
 *
 * CONNECTS TO: lib/api.ts (authApi two-factor calls), lib/auth.tsx, components/ui.tsx, the qrcode.react package.
 *
 * AI NOTE: Never save backup codes anywhere automatically. Keep the "I saved them" confirmation before leaving the page.
 */
import { useEffect, useState, type FormEvent } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Notice, Spinner } from "../components/ui";
import { authApi, describeError, type TwoFactorSetup } from "../lib/api";
import { useAuth } from "../lib/auth";
import type { PageRoute } from "../lib/page-registry";

export const route: PageRoute = { path: "/two-factor-setup", access: "public", title: "Two-factor login" };

export default function TwoFactorPage() {
  const { status, user, refreshUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const setupToken = (location.state as { setupToken?: string } | null)?.setupToken;

  const [setup, setSetup] = useState<TwoFactorSetup | null>(null);
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (status === "loading") return;
    if (!setupToken && status !== "authenticated") navigate("/login", { replace: true });
  }, [status, setupToken, navigate]);

  async function start() {
    setError(null);
    setBusy(true);
    try {
      setSetup(await authApi.twoFactorSetup(setupToken));
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const result = await authApi.twoFactorEnable(code.trim(), setupToken);
      setCodes(result.recoveryCodes);
      if (!setupToken) void refreshUser();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function copyCodes() {
    if (!codes) return;
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      setCopied(true);
    } catch {
      setError("Could not copy. Select the codes and copy them by hand.");
    }
  }

  function downloadCodes() {
    if (!codes) return;
    const blob = new Blob([`E Marks the Spot backup codes\nEach code works once.\n\n${codes.join("\n")}\n`], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "emarksthespot-backup-codes.txt";
    link.click();
    URL.revokeObjectURL(url);
  }

  function finish() {
    if (setupToken) {
      navigate("/login", { replace: true, state: { notice: "Two-factor login is on. Sign in with your password and the 6-digit code from your app." } });
    } else {
      navigate("/", { replace: true });
    }
  }

  if (status === "loading") return <Spinner label="Loading..." />;

  if (!setupToken && user?.twoFactorEnabled && !codes) {
    return (
      <div className="card auth-card">
        <h1>Two-factor login</h1>
        <Notice kind="ok">Two-factor login is already on for your account.</Notice>
        <p className="form-footer">
          <Link to="/">Back to Home</Link>
        </p>
      </div>
    );
  }

  return (
    <div className="card auth-card">
      <h1>Turn on two-factor login</h1>
      {setupToken ? <Notice kind="info">Admin accounts must use two-factor login. This takes about two minutes.</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}

      {codes ? (
        <div className="stack">
          <Notice kind="ok">Two-factor login is ON. Save your backup codes now: they are shown only once.</Notice>
          <div className="recovery-grid">
            {codes.map((c) => (
              <span className="code-box" key={c}>
                {c}
              </span>
            ))}
          </div>
          <div className="row">
            <button type="button" className="btn btn-secondary" onClick={() => void copyCodes()}>
              {copied ? "Copied!" : "Copy"}
            </button>
            <button type="button" className="btn btn-secondary" onClick={downloadCodes}>
              Download
            </button>
          </div>
          <label className="checkbox-row">
            <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
            <span>I saved my backup codes in a safe place.</span>
          </label>
          <button type="button" className="btn btn-primary" onClick={finish} disabled={!saved}>
            Continue
          </button>
        </div>
      ) : !setup ? (
        <div className="stack">
          <p className="muted">
            You will need an authenticator app on your phone (Google Authenticator, Authy or Microsoft Authenticator). Each time you sign in you will type
            the 6-digit code it shows.
          </p>
          <button type="button" className="btn btn-primary" onClick={() => void start()} disabled={busy}>
            {busy ? "Preparing..." : "Start"}
          </button>
        </div>
      ) : (
        <form className="stack" onSubmit={confirm} noValidate>
          <p className="muted">1. Open your authenticator app and scan this code.</p>
          <div className="qr-box">
            <QRCodeSVG value={setup.otpauthUri} size={190} />
          </div>
          <p className="muted small">Cannot scan? Type this key into the app by hand:</p>
          <div className="code-box">{setup.secret}</div>
          <div className="field">
            <label htmlFor="code">2. Type the 6-digit code from the app</label>
            <input id="code" type="text" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required />
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy || code.trim().length < 6}>
            {busy ? "Checking..." : "Turn on"}
          </button>
        </form>
      )}
    </div>
  );
}

// File: web/src/pages/two-factor.page.tsx
// End of file