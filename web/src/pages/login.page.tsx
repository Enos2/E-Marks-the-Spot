/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/login.page.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The Sign-in page (/login) of the E Marks the Spot website, including the two-factor step.
 *
 * DETAILED EXPLANATION:
 *   STEP 1 - password: one field for "email or username" and one for the password. On success the visitor goes back to the page they originally
 *   wanted (App.tsx stores it as "from") or to the home page.
 *   STEP 2 - authenticator code: if the account has two-factor login, the server answers "two_factor_required" AFTER the password is correct;
 *   the page then asks for the 6-digit code from the authenticator app (or a backup code) and signs in with it.
 *   ADMINS WITHOUT 2FA: the server answers "two_factor_setup_required" with a short-lived setup token. The page sends the admin to
 *   /two-factor-setup and passes the token in the router state (NOT in the address bar), so it is not stored in the browser history URL.
 *   ERRORS: the server uses the same generic message for a wrong password, an unknown account and a temporarily locked account, so this
 *   page never reveals which accounts exist. A notice (for example "Password changed") can arrive from other pages through the router state.
 *
 * CONNECTS TO: lib/auth.tsx (login), lib/api.ts (ApiError, describeError), pages/two-factor.page.tsx, pages/account.page.tsx.
 *
 * AI NOTE: Never log or store the password or the code.
 */
import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Notice } from "../components/ui";
import { ApiError, describeError } from "../lib/api";
import { useAuth } from "../lib/auth";
import type { PageRoute } from "../lib/page-registry";

export const route: PageRoute = { path: "/login", access: "guest", title: "Sign in" };

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const state = location.state as { from?: string; notice?: string } | null;
  const from = state?.from ?? "/";

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [step, setStep] = useState<"password" | "code">("password");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await login(identifier.trim(), password, step === "code" ? otp.trim() : undefined);
      navigate(from, { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === "two_factor_required") {
        setStep("code");
      } else if (err instanceof ApiError && err.code === "two_factor_setup_required") {
        const setupToken = err.setupToken();
        if (setupToken) navigate("/two-factor-setup", { state: { setupToken } });
        else setError(err.message);
      } else {
        setError(describeError(err));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card auth-card">
      <h1>Welcome back</h1>
      <p className="muted">{step === "password" ? "Sign in to see the places you have marked." : "Enter the 6-digit code from your authenticator app."}</p>

      <form className="form" onSubmit={handleSubmit} noValidate>
        {state?.notice ? <Notice kind="ok">{state.notice}</Notice> : null}
        {error ? <Notice kind="error">{error}</Notice> : null}

        {step === "password" ? (
          <>
            <div className="field">
              <label htmlFor="identifier">Email or username</label>
              <input
                id="identifier"
                type="text"
                autoComplete="username"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="password">Password</label>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
          </>
        ) : (
          <div className="field">
            <label htmlFor="otp">Authentication code</label>
            <input
              id="otp"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={otp}
              onChange={(e) => setOtp(e.target.value)}
              autoFocus
              required
            />
            <span className="hint">Lost your phone? Type one of your backup codes instead.</span>
          </div>
        )}

        <button
          type="submit"
          className="btn btn-primary"
          disabled={busy || identifier.trim().length < 3 || password.length === 0 || (step === "code" && otp.trim().length < 6)}
        >
          {busy ? "Signing in..." : step === "code" ? "Verify and sign in" : "Sign in"}
        </button>
        {step === "code" ? (
          <button type="button" className="btn btn-ghost" onClick={() => { setStep("password"); setOtp(""); }}>
            Back
          </button>
        ) : null}
      </form>

      <p className="form-footer">
        <Link to="/forgot-password">Forgot your password?</Link>
      </p>
      <p className="form-footer">
        New here? <Link to="/register">Create an account</Link>
      </p>
    </div>
  );
}

// File: web/src/pages/login.page.tsx
// End of file