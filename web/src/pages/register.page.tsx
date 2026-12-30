/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/register.page.tsx
 * STATUS: UPDATED FILE - the whole page is available in English and Kiswahili (labels, hints, errors and the consent sentence).
 *
 * PURPOSE:
 *   The Create-account page (/register) of the E Marks the Spot website.
 *
 * DETAILED EXPLANATION:
 *   - Collects email, username, display name, password and a confirmation. During the closed beta it also asks for the INVITE CODE (the page asks the server whether one is needed).
 *   - validate() repeats the server's simple rules (username pattern, 10+ character password, matching passwords) for instant feedback, in the chosen language.
 *     The SERVER stays the real authority: it also rejects common or weak passwords and emails/usernames that are already taken (those server messages are in English).
 *   - INVITE: the code is sent to the server first; if it is valid the server keeps it in a short-lived secure cookie and the sign-up request that follows carries it. A wrong code stops the sign-up
 *     with a clear message. A used code cannot be used again.
 *   - CONSENT: the person must tick that they meet the minimum age and agree to the Terms of Use and the Privacy Policy (both open in a new tab). Right after the account is created the acceptance
 *     of the CURRENT version is recorded on the server (date and version).
 *   - After the account is created the visitor is signed in at once and a "verify your email" message is sent by the server in the background.
 *   - New accounts are private by default: nothing is shared until the person chooses to share it.
 *
 * CONNECTS TO: lib/auth.tsx (register), lib/api.ts (describeError), lib/launch-api.ts (invitesApi, legalApi), lib/legal-content.ts, lib/i18n.tsx, components/ui.tsx (Notice).
 *
 * AI NOTE: Never log or store the password. Keep the client-side rules in sync with the server's zod schema in server/src/modules/auth/auth.ts.
 */
import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Notice } from "../components/ui";
import { describeError } from "../lib/api";
import { useAuth } from "../lib/auth";
import type { Translate } from "../lib/i18n-core";
import { useI18n } from "../lib/i18n";
import { invitesApi, legalApi } from "../lib/launch-api";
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

function validate(v: Values, t: Translate): string | null {
  if (!/^\S+@\S+\.\S+$/.test(v.email.trim())) return t("Please enter a valid email address.");
  if (!/^[A-Za-z0-9_]{3,30}$/.test(v.username.trim())) return t("Username must be 3-30 characters: letters, numbers and underscores only.");
  if (v.displayName.trim().length < 1 || v.displayName.trim().length > 60) return t("Display name must be between 1 and 60 characters.");
  if (v.password.length < 10) return t("Password must be at least 10 characters long.");
  if (v.password !== v.confirm) return t("The two passwords do not match.");
  return null;
}

export default function RegisterPage() {
  const { register } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();
  const [values, setValues] = useState<Values>({ email: "", username: "", displayName: "", password: "", confirm: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [inviteRequired, setInviteRequired] = useState(false);
  const [inviteCode, setInviteCode] = useState("");

  useEffect(() => {
    let cancelled = false;
    invitesApi
      .required()
      .then((result) => {
        if (!cancelled) setInviteRequired(result.required);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const update = (field: keyof Values, value: string) => setValues((prev) => ({ ...prev, [field]: value }));

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const problem = validate(values, t);
    if (problem) {
      setError(problem);
      return;
    }
    if (inviteRequired && inviteCode.trim().length === 0) {
      setError(t("Sign-up is by invitation during the beta. Please enter your invite code."));
      return;
    }
    if (!agreed) {
      setError(t("Please tick the box to agree to the Terms of Use and the Privacy Policy."));
      return;
    }
    setBusy(true);
    try {
      if (inviteRequired) await invitesApi.check(inviteCode.trim());
      await register({
        email: values.email.trim(),
        username: values.username.trim(),
        displayName: values.displayName.trim(),
        password: values.password,
      });
      void legalApi.accept().catch(() => undefined);
      navigate("/", { replace: true });
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card auth-card">
      <h1>{t("Create your account")}</h1>
      <p className="muted">{t("Start marking the places that matter to you. Your marks stay private until you choose to share them.")}</p>

      <form className="form" onSubmit={handleSubmit} noValidate>
        {error ? <Notice kind="error">{error}</Notice> : null}

        {inviteRequired ? (
          <div className="field">
            <label htmlFor="invite">{t("Invite code")}</label>
            <input id="invite" type="text" autoComplete="off" autoCapitalize="characters" value={inviteCode} onChange={(e) => setInviteCode(e.target.value)} placeholder="EMTS-XXXX-XXXX" required />
            <span className="hint">{t("E Marks the Spot is in a closed beta. Use the code you were sent.")}</span>
          </div>
        ) : null}

        <div className="field">
          <label htmlFor="email">{t("Email")}</label>
          <input id="email" type="email" autoComplete="email" value={values.email} onChange={(e) => update("email", e.target.value)} required />
        </div>
        <div className="field">
          <label htmlFor="username">{t("Username")}</label>
          <input id="username" type="text" autoComplete="username" value={values.username} onChange={(e) => update("username", e.target.value)} required />
          <span className="hint">{t("3-30 characters: letters, numbers and underscores.")}</span>
        </div>
        <div className="field">
          <label htmlFor="displayName">{t("Display name")}</label>
          <input id="displayName" type="text" autoComplete="name" value={values.displayName} onChange={(e) => update("displayName", e.target.value)} required />
        </div>
        <div className="field">
          <label htmlFor="new-password">{t("Password")}</label>
          <input id="new-password" type="password" autoComplete="new-password" value={values.password} onChange={(e) => update("password", e.target.value)} required />
          <span className="hint">{t("At least 10 characters. Avoid common passwords and your own name.")}</span>
        </div>
        <div className="field">
          <label htmlFor="confirm-password">{t("Confirm password")}</label>
          <input id="confirm-password" type="password" autoComplete="new-password" value={values.confirm} onChange={(e) => update("confirm", e.target.value)} required />
        </div>

        <label className="checkbox-row">
          <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
          <span>
            {t("I am at least {age} years old (or I have a parent or guardian's permission) and I agree to the", { age: LEGAL.minimumAge })}{" "}
            <Link to="/terms" target="_blank" rel="noopener noreferrer">
              {t("Terms of Use")}
            </Link>{" "}
            {t("and the")}{" "}
            <Link to="/privacy" target="_blank" rel="noopener noreferrer">
              {t("Privacy Policy")}
            </Link>
            .
          </span>
        </label>

        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? t("Creating account...") : t("Create account")}
        </button>
      </form>

      <p className="form-footer">
        {t("Already have an account?")} <Link to="/login">{t("Sign in")}</Link>
      </p>
    </div>
  );
}

// File: web/src/pages/register.page.tsx
// End of file