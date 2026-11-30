/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/account.page.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Three small account-recovery pages in one file: "Forgot password" (/forgot-password), "Reset password" (/reset-password) and
 *   "Verify email" (/verify-email). The links in the emails the server sends point to the last two.
 *
 * DETAILED EXPLANATION:
 *   FORGOT PASSWORD: the visitor types their email. The server ALWAYS answers "if that email has an account, we sent a link" (so nobody can use
 *   this form to find out who has an account) and sends the link in the background.
 *   RESET PASSWORD: the emailed link carries a single-use token (?token=...). The visitor chooses a new password; the server checks the token,
 *   applies the password rules, ends every old session and unlocks the account. Then the visitor is sent to the sign-in page.
 *   VERIFY EMAIL: the emailed link also carries a token. The page confirms it automatically ONCE (a guard stops the double run that React's
 *   development mode causes, which would otherwise burn the single-use token), and refreshes the signed-in user so the reminder banner disappears.
 *   This file exports `pages` (a list) instead of a single page; see lib/page-registry.ts.
 *
 * CONNECTS TO: lib/api.ts (authApi), lib/auth.tsx (refreshUser), components/ui.tsx.
 *
 * AI NOTE: Never show whether an email exists. Never put the new password anywhere except the request body.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Notice, Spinner } from "../components/ui";
import { authApi, describeError } from "../lib/api";
import { useAuth } from "../lib/auth";
import type { PageEntry } from "../lib/page-registry";

function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      setDone((await authApi.forgotPassword(email.trim())).message);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card auth-card">
      <h1>Forgot your password?</h1>
      <p className="muted">Type your email and we will send you a link to choose a new one.</p>
      {done ? (
        <Notice kind="ok">{done}</Notice>
      ) : (
        <form className="form" onSubmit={handleSubmit} noValidate>
          {error ? <Notice kind="error">{error}</Notice> : null}
          <div className="field">
            <label htmlFor="email">Email</label>
            <input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy || !/^\S+@\S+\.\S+$/.test(email.trim())}>
            {busy ? "Sending..." : "Send reset link"}
          </button>
        </form>
      )}
      <p className="form-footer">
        <Link to="/login">Back to sign in</Link>
      </p>
    </div>
  );
}

function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (password.length < 10) return setError("Password must be at least 10 characters long.");
    if (password !== confirm) return setError("The two passwords do not match.");
    setBusy(true);
    try {
      await authApi.resetPassword(token, password);
      navigate("/login", { replace: true, state: { notice: "Your password was changed. Sign in with your new password." } });
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  if (!token) {
    return (
      <div className="card auth-card">
        <h1>Reset password</h1>
        <Notice kind="error">This link is incomplete. Open the link from your email again, or request a new one.</Notice>
        <p className="form-footer">
          <Link to="/forgot-password">Request a new link</Link>
        </p>
      </div>
    );
  }

  return (
    <div className="card auth-card">
      <h1>Choose a new password</h1>
      <form className="form" onSubmit={handleSubmit} noValidate>
        {error ? <Notice kind="error">{error}</Notice> : null}
        <div className="field">
          <label htmlFor="new-password">New password</label>
          <input id="new-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          <span className="hint">At least 10 characters. Avoid common passwords and your own name.</span>
        </div>
        <div className="field">
          <label htmlFor="confirm-password">Confirm new password</label>
          <input id="confirm-password" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Saving..." : "Change password"}
        </button>
      </form>
    </div>
  );
}

function VerifyEmailPage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const { status, refreshUser } = useAuth();
  const started = useRef(false);
  const [state, setState] = useState<"working" | "ok" | "failed">(token ? "working" : "failed");
  const [error, setError] = useState<string | null>(token ? null : "This link is incomplete. Open the link from your email again.");

  useEffect(() => {
    if (!token || started.current) return;
    started.current = true;
    authApi
      .verifyEmail(token)
      .then(() => {
        setState("ok");
        void refreshUser();
      })
      .catch((err: unknown) => {
        setError(describeError(err));
        setState("failed");
      });
  }, [token, refreshUser]);

  return (
    <div className="card auth-card">
      <h1>Verify your email</h1>
      {state === "working" ? <Spinner label="Verifying..." /> : null}
      {state === "ok" ? <Notice kind="ok">Your email is verified. Thank you!</Notice> : null}
      {state === "failed" ? <Notice kind="error">{error}</Notice> : null}
      <p className="form-footer">
        <Link to="/">{status === "authenticated" ? "Go to your home page" : "Back to Home"}</Link>
      </p>
    </div>
  );
}

export const pages: PageEntry[] = [
  { route: { path: "/forgot-password", access: "guest", title: "Forgot password" }, Component: ForgotPasswordPage },
  { route: { path: "/reset-password", access: "public", title: "Reset password" }, Component: ResetPasswordPage },
  { route: { path: "/verify-email", access: "public", title: "Verify email" }, Component: VerifyEmailPage },
];

// File: web/src/pages/account.page.tsx
// End of file