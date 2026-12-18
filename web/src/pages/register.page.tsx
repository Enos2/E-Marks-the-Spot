/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/register.page.tsx
 * STATUS: UPDATED FILE - adds the required tick box "I agree to the Terms of Use and the Privacy Policy" (with links to both and the minimum age), checked before the account is created.
 *
 * PURPOSE:
 *   The Create-account page (/register) of the E Marks the Spot website.
 *
 * DETAILED EXPLANATION:
 *   - Collects email, username, display name, password and a confirmation.
 *   - validateRegister() repeats the server's simple rules (username pattern, 10+ character password, matching passwords) for instant feedback.
 *     The SERVER stays the real authority: it also rejects common or weak passwords and emails/usernames that are already taken.
 *   - After the account is created the visitor is signed in at once and a "verify your email" message is sent by the server in the background.
 *     The top bar then shows a reminder until the email is verified.
 *   - New accounts are private by default: nothing is shared until the person chooses to share it.
 *   - CONSENT: the person must tick that they meet the minimum age and agree to the Terms of Use and the Privacy Policy (both open in a new tab). The tick is checked in the browser; the server does not
 *     record the date of consent yet (a possible later improvement).
 *
 * CONNECTS TO: lib/auth.tsx (register), lib/api.ts (describeError), components/ui.tsx (Notice).
 *
 * AI NOTE: Never log or store the password. Keep the client-side rules in sync with the server's zod schema in server/src/modules/auth/auth.ts.
 */
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Notice } from "../components/ui";
import { describeError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { LEGAL } from "../lib/legal-content";
import type { PageRoute } from "../lib/page-registry";

export const route: PageRoute = { path: "/register", access: "guest", title: "Create account" };

interface Values {
  email: string;
  username: string;
  displayName: string;
  password: string;
  confirm: string;
}

function validate(v: Values): string | null {
  if (!/^\S+@\S+\.\S+$/.test(v.email.trim())) return "Please enter a valid email address.";
  if (!/^[A-Za-z0-9_]{3,30}$/.test(v.username.trim())) return "Username must be 3-30 characters: letters, numbers and underscores only.";
  if (v.displayName.trim().length < 1 || v.displayName.trim().length > 60) return "Display name must be between 1 and 60 characters.";
  if (v.password.length < 10) return "Password must be at least 10 characters long.";
  if (v.password !== v.confirm) return "The two passwords do not match.";
  return null;
}

export default function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [values, setValues] = useState<Values>({ email: "", username: "", displayName: "", password: "", confirm: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [agreed, setAgreed] = useState(false);

  const update = (field: keyof Values, value: string) => setValues((prev) => ({ ...prev, [field]: value }));

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const problem = validate(values);
    if (problem) {
      setError(problem);
      return;
    }
    if (!agreed) {
      setError("Please tick the box to agree to the Terms of Use and the Privacy Policy.");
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
      navigate("/", { replace: true });
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card auth-card">
      <h1>Create your account</h1>
      <p className="muted">Start marking the places that matter to you. Your marks stay private until you choose to share them.</p>

      <form className="form" onSubmit={handleSubmit} noValidate>
        {error ? <Notice kind="error">{error}</Notice> : null}

        <div className="field">
          <label htmlFor="email">Email</label>
          <input id="email" type="email" autoComplete="email" value={values.email} onChange={(e) => update("email", e.target.value)} required />
        </div>
        <div className="field">
          <label htmlFor="username">Username</label>
          <input id="username" type="text" autoComplete="username" value={values.username} onChange={(e) => update("username", e.target.value)} required />
          <span className="hint">3-30 characters: letters, numbers and underscores.</span>
        </div>
        <div className="field">
          <label htmlFor="displayName">Display name</label>
          <input id="displayName" type="text" autoComplete="name" value={values.displayName} onChange={(e) => update("displayName", e.target.value)} required />
        </div>
        <div className="field">
          <label htmlFor="new-password">Password</label>
          <input id="new-password" type="password" autoComplete="new-password" value={values.password} onChange={(e) => update("password", e.target.value)} required />
          <span className="hint">At least 10 characters. Avoid common passwords and your own name.</span>
        </div>
        <div className="field">
          <label htmlFor="confirm-password">Confirm password</label>
          <input id="confirm-password" type="password" autoComplete="new-password" value={values.confirm} onChange={(e) => update("confirm", e.target.value)} required />
        </div>

        <label className="checkbox-row">
          <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
          <span>
            I am at least {LEGAL.minimumAge} years old (or I have a parent or guardian's permission) and I agree to the{" "}
            <Link to="/terms" target="_blank" rel="noopener noreferrer">
              Terms of Use
            </Link>{" "}
            and the{" "}
            <Link to="/privacy" target="_blank" rel="noopener noreferrer">
              Privacy Policy
            </Link>
            .
          </span>
        </label>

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

// File: web/src/pages/register.page.tsx
// End of file