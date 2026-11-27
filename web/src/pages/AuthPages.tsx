/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/AuthPages.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The two account pages of the E Marks the Spot website: the Sign-in page (LoginPage) and the Create-account page
 *   (RegisterPage).
 *
 * DETAILED EXPLANATION:
 *   LoginPage
 *     - One field for "email or username" and one for the password (the server accepts either form of identifier).
 *     - On submit it calls login() from useAuth(). On success the visitor is sent to the page they originally wanted
 *       (App.tsx stores it in the router state as "from") or to /my-marks.
 *     - On failure it shows the server's message. The server deliberately gives the same generic message for a wrong
 *       password, an unknown account and a temporarily locked account, so the page never reveals which accounts exist.
 *
 *   RegisterPage
 *     - Collects email, username, display name, password and a confirmation.
 *     - validateRegister() repeats the server's simple rules (username pattern, 10+ character password, matching
 *       passwords) so people get instant feedback. The SERVER remains the real authority and also rejects common or
 *       weak passwords; its message is shown if that happens.
 *     - On success the account is created, the visitor is signed in automatically and sent to /my-marks.
 *
 *   BOTH PAGES: the submit button is disabled while the request runs (prevents double submits), inputs carry the right
 *   autocomplete hints so password managers work, and errors are announced with role="alert" for screen readers.
 *
 * CONNECTS TO: web/src/lib/auth.tsx (useAuth), web/src/lib/api.ts (describeError), web/src/styles/global.css (form classes).
 *
 * AI NOTE: Never log or store the password anywhere in the browser. Do not store tokens here; auth.tsx and api.ts own that.
 *          Add "forgot password" and "verify email" pages here when the server supports them.
 */
import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { describeError } from "../lib/api";
import { useAuth } from "../lib/auth";

/* ------------------------------------------------------------------ */
/* Login                                                                */
/* ------------------------------------------------------------------ */

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? "/my-marks";

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await login(identifier.trim(), password);
      navigate(from, { replace: true });
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card auth-card">
      <h1>Welcome back</h1>
      <p className="muted">Sign in to see the places you have marked.</p>

      <form className="form" onSubmit={handleSubmit} noValidate>
        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}

        <div className="field">
          <label htmlFor="identifier">Email or username</label>
          <input
            id="identifier"
            name="identifier"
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
            name="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>

        <button type="submit" className="btn btn-primary" disabled={busy || identifier.trim().length < 3 || password.length === 0}>
          {busy ? "Signing in..." : "Sign in"}
        </button>
      </form>

      <p className="form-footer">
        New here? <Link to="/register">Create an account</Link>
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Register                                                             */
/* ------------------------------------------------------------------ */

interface RegisterValues {
  email: string;
  username: string;
  displayName: string;
  password: string;
  confirm: string;
}

function validateRegister(v: RegisterValues): string | null {
  if (!/^[A-Za-z0-9_]{3,30}$/.test(v.username)) {
    return "Username must be 3-30 characters: letters, numbers and underscores only.";
  }
  if (v.displayName.trim().length < 1 || v.displayName.trim().length > 60) {
    return "Display name must be between 1 and 60 characters.";
  }
  if (v.password.length < 10) return "Password must be at least 10 characters long.";
  if (v.password !== v.confirm) return "The two passwords do not match.";
  return null;
}

export function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();

  const [values, setValues] = useState<RegisterValues>({ email: "", username: "", displayName: "", password: "", confirm: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function update(field: keyof RegisterValues, value: string) {
    setValues((prev) => ({ ...prev, [field]: value }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const problem = validateRegister(values);
    if (problem) {
      setError(problem);
      return;
    }

    setBusy(true);
    try {
      await register({
        email: values.email.trim(),
        username: values.username.trim(),
        displayName: values.displayName.trim(),
        password: values.password,
      });
      navigate("/my-marks", { replace: true });
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card auth-card">
      <h1>Create your account</h1>
      <p className="muted">Start marking the places that matter to you. Your marks are private until you choose to share them.</p>

      <form className="form" onSubmit={handleSubmit} noValidate>
        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}

        <div className="field">
          <label htmlFor="email">Email</label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            value={values.email}
            onChange={(e) => update("email", e.target.value)}
            required
          />
        </div>

        <div className="field">
          <label htmlFor="username">Username</label>
          <input
            id="username"
            name="username"
            type="text"
            autoComplete="username"
            value={values.username}
            onChange={(e) => update("username", e.target.value)}
            required
          />
          <span className="hint">3-30 characters: letters, numbers and underscores.</span>
        </div>

        <div className="field">
          <label htmlFor="displayName">Display name</label>
          <input
            id="displayName"
            name="displayName"
            type="text"
            autoComplete="name"
            value={values.displayName}
            onChange={(e) => update("displayName", e.target.value)}
            required
          />
        </div>

        <div className="field">
          <label htmlFor="new-password">Password</label>
          <input
            id="new-password"
            name="password"
            type="password"
            autoComplete="new-password"
            value={values.password}
            onChange={(e) => update("password", e.target.value)}
            required
          />
          <span className="hint">At least 10 characters. Avoid common passwords and your own name.</span>
        </div>

        <div className="field">
          <label htmlFor="confirm-password">Confirm password</label>
          <input
            id="confirm-password"
            name="confirm"
            type="password"
            autoComplete="new-password"
            value={values.confirm}
            onChange={(e) => update("confirm", e.target.value)}
            required
          />
        </div>

        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Creating account..." : "Create account"}
        </button>
      </form>

      <p className="form-footer">
        Already have an account? <Link to="/login">Sign in</Link>
      </p>
    </div>
  );
}

// File: web/src/pages/AuthPages.tsx
// End of file