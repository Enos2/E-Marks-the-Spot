/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/settings.page.tsx
 * STATUS: UPDATED FILE - "Download my data" now also includes the member's collections (they are fetched from the collections export route and added to the downloaded file).
 *
 * PURPOSE:
 *   The Settings page (/settings): everything a member controls about their account, privacy, safety, security and data.
 *
 * DETAILED EXPLANATION:
 *   FIVE TABS
 *     PROFILE   profile picture (uploaded straight to the photo service), display name, bio, email and its verification (with "Resend email"), and a link to
 *               Appearance (themes).
 *     PRIVACY   the visibility NEW marks start with (only me / friends / everyone), who may follow (anyone, or only people you approve), and the list of
 *               people you blocked with "Unblock".
 *     SAFETY    EMERGENCY CONTACTS (up to 5; a phone number, an email and/or another member's username; choose which kinds of alert each one gets) and
 *               HELPER MODE (off by default: lets nearby people in need find you; choose the distance, say if you have first-aid training, and share your
 *               current location so alerts near you reach you). Phone numbers and emails are stored encrypted on the server.
 *     SECURITY  two-factor login (turn on, turn off, new backup codes), change password (asks for the 2FA code when it is on), and the devices signed in to
 *               the account with "Sign out this device" and "Sign out everywhere".
 *     DATA      "Download my data" (everything the app holds about you as a file, INCLUDING your collections; asks for the password) and "Delete my account" (asks for the password and
 *               the word DELETE; the account is hidden at once and erased for good after 30 days).
 *   Every change is confirmed with a message; errors are shown in plain words.
 *
 * CONNECTS TO: lib/endpoints.ts (usersApi, socialApi, uploadAvatar), lib/collections-api.ts, lib/api.ts (authApi), lib/auth.tsx, components/ui.tsx.
 *
 * AI NOTE: Never show or log passwords. Contacts cannot clear a channel with an edit (the server patch only sets values); to remove a phone or email, delete the
 *          contact and add it again. The collections part of the data file is added HERE in the browser because the server's own export (users module) does not know collections yet.
 */
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Avatar, Notice, PageHeader, Spinner, Tabs } from "../components/ui";
import { authApi, describeError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { collectionsApi } from "../lib/collections-api";
import {
  socialApi,
  uploadAvatar,
  usersApi,
  type ContactInput,
  type EmergencyContact,
  type HelpKind,
  type MyProfile,
  type Visibility,
} from "../lib/endpoints";
import { VISIBILITY_LABEL, formatDateTime, timeAgo } from "../lib/format";
import { getBrowserPosition, useAsync } from "../lib/hooks";
import type { PageRoute } from "../lib/page-registry";
import "../styles/pages.css";

export const route: PageRoute = { path: "/settings", access: "auth", title: "Settings" };

type TabId = "profile" | "privacy" | "safety" | "security" | "data";
const TABS: Array<{ id: TabId; label: string }> = [
  { id: "profile", label: "Profile" },
  { id: "privacy", label: "Privacy" },
  { id: "safety", label: "Safety" },
  { id: "security", label: "Security" },
  { id: "data", label: "My data" },
];

const KINDS: Array<{ kind: HelpKind; label: string }> = [
  { kind: "lost", label: "I am lost" },
  { kind: "directions", label: "Directions" },
  { kind: "medical", label: "Medical" },
  { kind: "safety", label: "Safety" },
];

/* ------------------------------------------------------------------ */
/* Profile                                                              */
/* ------------------------------------------------------------------ */

function ProfileSection({ profile, onChanged }: { profile: MyProfile; onChanged: () => void }) {
  const { refreshUser } = useAuth();
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [bio, setBio] = useState(profile.bio ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resent, setResent] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      await usersApi.updateMe({ displayName: displayName.trim(), bio: bio.trim() ? bio.trim() : null });
      setMessage("Saved.");
      onChanged();
      void refreshUser();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function changePicture(file: File | undefined) {
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      await uploadAvatar(file);
      setMessage("Profile picture updated.");
      onChanged();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    try {
      await authApi.resendVerification();
      setResent(true);
    } catch (err) {
      setError(describeError(err));
    }
  }

  return (
    <div className="card settings-card">
      <h2>Your profile</h2>
      {message ? <Notice kind="ok">{message}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}

      <div className="avatar-edit">
        <Avatar person={{ displayName: profile.displayName, avatarUrl: profile.avatarUrl }} size={80} />
        <div className="field">
          <label htmlFor="avatar-file">Profile picture</label>
          <input id="avatar-file" type="file" accept="image/*" disabled={busy} onChange={(e) => { void changePicture(e.target.files?.[0]); e.target.value = ""; }} />
        </div>
      </div>

      <form className="form" onSubmit={save}>
        <div className="field">
          <label htmlFor="set-name">Display name</label>
          <input id="set-name" type="text" maxLength={60} value={displayName} onChange={(e) => setDisplayName(e.target.value)} required />
        </div>
        <div className="field">
          <label htmlFor="set-bio">About you</label>
          <textarea id="set-bio" rows={3} maxLength={500} value={bio} onChange={(e) => setBio(e.target.value)} />
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy || !displayName.trim()}>
          {busy ? "Saving..." : "Save changes"}
        </button>
      </form>

      <div className="settings-row">
        <div>
          <strong>Username</strong>
          <div className="muted">@{profile.username}</div>
        </div>
        <Link to={`/u/${profile.username}`} className="btn btn-secondary">
          View my profile
        </Link>
      </div>
      <div className="settings-row">
        <div>
          <strong>Email</strong>
          <div className="muted">{profile.email}</div>
        </div>
        {profile.emailVerified ? (
          <span className="badge">Verified</span>
        ) : resent ? (
          <span className="muted small">Sent! Check your inbox.</span>
        ) : (
          <button type="button" className="btn btn-secondary" onClick={() => void resend()}>
            Verify email
          </button>
        )}
      </div>
      <div className="settings-row">
        <div>
          <strong>Appearance</strong>
          <div className="muted">Choose a theme: Heritage, Sunrise, Midnight or Auto.</div>
        </div>
        <Link to="/appearance" className="btn btn-secondary">
          Change theme
        </Link>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Privacy                                                              */
/* ------------------------------------------------------------------ */

function PrivacySection({ profile, onChanged }: { profile: MyProfile; onChanged: () => void }) {
  const [visibility, setVisibility] = useState<Visibility>(profile.defaultVisibility);
  const [followPolicy, setFollowPolicy] = useState<"open" | "approval">(profile.followPolicy);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const blocks = useAsync(() => socialApi.blocks(), []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      await usersApi.updateMe({ defaultVisibility: visibility, followPolicy });
      setMessage("Saved.");
      onChanged();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function unblock(id: string) {
    try {
      await socialApi.unblock(id);
      blocks.reload();
    } catch (err) {
      setError(describeError(err));
    }
  }

  return (
    <>
      <form className="card settings-card" onSubmit={save}>
        <h2>Privacy</h2>
        {message ? <Notice kind="ok">{message}</Notice> : null}
        {error ? <Notice kind="error">{error}</Notice> : null}
        <div className="field">
          <label htmlFor="set-visibility">New marks start as visible to</label>
          <select id="set-visibility" value={visibility} onChange={(e) => setVisibility(e.target.value as Visibility)}>
            {(["private", "friends", "public"] as Visibility[]).map((v) => (
              <option key={v} value={v}>
                {VISIBILITY_LABEL[v]}
              </option>
            ))}
          </select>
          <span className="hint">You can still change each mark. "Only me" is the safest choice.</span>
        </div>
        <div className="field">
          <label htmlFor="set-follow">Who can follow you</label>
          <select id="set-follow" value={followPolicy} onChange={(e) => setFollowPolicy(e.target.value as "open" | "approval")}>
            <option value="open">Anyone</option>
            <option value="approval">Only people I approve</option>
          </select>
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Saving..." : "Save privacy settings"}
        </button>
      </form>

      <div className="card settings-card">
        <h2>Blocked people</h2>
        {blocks.loading && !blocks.data ? <Spinner label="Loading..." /> : null}
        {blocks.data && blocks.data.items.length === 0 ? <p className="muted">You have not blocked anyone.</p> : null}
        {blocks.data?.items.map((p) => (
          <div className="person-row" key={p.id}>
            <Avatar person={p} size={38} />
            <div style={{ flex: 1 }}>
              <strong>{p.displayName}</strong>
              <div className="muted small">@{p.username}</div>
            </div>
            <button type="button" className="btn btn-secondary" onClick={() => void unblock(p.id)}>
              Unblock
            </button>
          </div>
        ))}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Safety: emergency contacts and helper mode                           */
/* ------------------------------------------------------------------ */

function ContactForm({ initial, onSaved, onCancel }: { initial?: EmergencyContact; onSaved: () => void; onCancel: () => void }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [relationship, setRelationship] = useState(initial?.relationship ?? "");
  const [phone, setPhone] = useState(initial?.phone ?? "");
  const [email, setEmail] = useState(initial?.email ?? "");
  const [linked, setLinked] = useState(initial?.linkedUsername ?? "");
  const [kinds, setKinds] = useState<HelpKind[]>(initial?.notifyKinds ?? ["lost", "medical", "safety"]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleKind(kind: HelpKind) {
    setKinds((previous) => (previous.includes(kind) ? previous.filter((k) => k !== kind) : [...previous, kind]));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!name.trim()) return setError("Please enter the contact's name.");
    if (!phone.trim() && !email.trim() && !linked.trim()) return setError("Add a phone number, an email or an app username.");
    if (kinds.length === 0) return setError("Choose at least one kind of alert.");

    const input: ContactInput = {
      name: name.trim(),
      ...(relationship.trim() ? { relationship: relationship.trim() } : {}),
      ...(phone.trim() ? { phone: phone.trim().replace(/[\s-]/g, "") } : {}),
      ...(email.trim() ? { email: email.trim() } : {}),
      ...(linked.trim() ? { linkedUsername: linked.trim().replace(/^@/, "") } : {}),
      notifyKinds: kinds,
    };
    setBusy(true);
    try {
      if (initial) await usersApi.updateContact(initial.id, input);
      else await usersApi.addContact(input);
      onSaved();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card stack" onSubmit={submit} noValidate>
      <strong>{initial ? "Edit contact" : "Add an emergency contact"}</strong>
      {error ? <Notice kind="error">{error}</Notice> : null}
      <div className="row">
        <div className="field grow">
          <label htmlFor="c-name">Name</label>
          <input id="c-name" type="text" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div className="field grow">
          <label htmlFor="c-rel">Relationship (optional)</label>
          <input id="c-rel" type="text" maxLength={40} value={relationship} onChange={(e) => setRelationship(e.target.value)} placeholder="Sister, friend..." />
        </div>
      </div>
      <div className="row">
        <div className="field grow">
          <label htmlFor="c-phone">Phone</label>
          <input id="c-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+254712345678" />
        </div>
        <div className="field grow">
          <label htmlFor="c-email">Email</label>
          <input id="c-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="field grow">
          <label htmlFor="c-linked">App username</label>
          <input id="c-linked" type="text" value={linked} onChange={(e) => setLinked(e.target.value)} placeholder="their username" />
        </div>
      </div>
      <div className="stack">
        <span className="small">Send this person alerts for:</span>
        <div className="row">
          {KINDS.map((k) => (
            <label className="checkbox-row" key={k.kind}>
              <input type="checkbox" checked={kinds.includes(k.kind)} onChange={() => toggleKind(k.kind)} />
              <span>{k.label}</span>
            </label>
          ))}
        </div>
      </div>
      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Saving..." : "Save contact"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function ContactsPanel() {
  const contacts = useAsync(() => usersApi.contacts(), []);
  const [editing, setEditing] = useState<EmergencyContact | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function remove(id: string) {
    if (!window.confirm("Remove this contact?")) return;
    try {
      await usersApi.deleteContact(id);
      contacts.reload();
    } catch (err) {
      setError(describeError(err));
    }
  }

  return (
    <div className="card settings-card">
      <h2>Emergency contacts</h2>
      <p className="muted">When you press the "I am lost" button, these people are alerted first. Phone numbers and emails are stored encrypted.</p>
      {error ? <Notice kind="error">{error}</Notice> : null}
      {contacts.loading && !contacts.data ? <Spinner label="Loading..." /> : null}
      {contacts.data?.items.map((c) => (
        <div className="settings-row" key={c.id}>
          <div>
            <strong>{c.name}</strong> {c.relationship ? <span className="muted">· {c.relationship}</span> : null}
            <div className="muted small">
              {[c.phone, c.email, c.linkedUsername ? `@${c.linkedUsername} (in the app)` : null].filter(Boolean).join(" · ")}
            </div>
            <div className="muted small">Alerts: {c.notifyKinds.join(", ")}</div>
          </div>
          <div className="row">
            <button type="button" className="btn btn-secondary" onClick={() => setEditing(c)}>
              Edit
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => void remove(c.id)}>
              Remove
            </button>
          </div>
        </div>
      ))}
      {contacts.data && contacts.data.items.length === 0 && editing === null ? <p className="muted">No contacts yet. Add at least one person you trust.</p> : null}

      {editing ? (
        <ContactForm
          key={editing === "new" ? "new" : editing.id}
          {...(editing !== "new" ? { initial: editing } : {})}
          onSaved={() => {
            setEditing(null);
            contacts.reload();
          }}
          onCancel={() => setEditing(null)}
        />
      ) : contacts.data && contacts.data.items.length < contacts.data.max ? (
        <button type="button" className="btn btn-primary" onClick={() => setEditing("new")}>
          ＋ Add a contact
        </button>
      ) : null}
    </div>
  );
}

function HelperPanel() {
  const helper = useAsync(() => usersApi.helper(), []);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [radius, setRadius] = useState<number | null>(null);
  const [trained, setTrained] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const current = helper.data?.helper;
  const isEnabled = enabled ?? current?.enabled ?? false;
  const radiusM = radius ?? current?.radiusM ?? 3000;
  const isTrained = trained ?? current?.medicalTrained ?? false;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      await usersApi.setHelper({ enabled: isEnabled, radiusM, medicalTrained: isTrained });
      setMessage(isEnabled ? "Helper mode is on." : "Helper mode is off.");
      helper.reload();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function shareLocation() {
    setError(null);
    setMessage(null);
    try {
      const pos = await getBrowserPosition();
      await usersApi.helperLocation({ lat: pos.lat, lng: pos.lng, accuracy: pos.accuracy });
      setMessage("Your location was shared. Alerts near you can now reach you for the next 30 minutes.");
    } catch (err) {
      setError(err instanceof Error ? err.message : describeError(err));
    }
  }

  return (
    <form className="card settings-card" onSubmit={save}>
      <h2>Helper mode</h2>
      <p className="muted">
        Turn this on to be told when someone nearby needs help. You see only an approximate position until that person accepts your offer. It is OFF by
        default and you can turn it off at any time.
      </p>
      {message ? <Notice kind="ok">{message}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
      <label className="checkbox-row">
        <input type="checkbox" checked={isEnabled} onChange={(e) => setEnabled(e.target.checked)} />
        <span>
          <strong>I am willing to help people nearby</strong>
        </span>
      </label>
      {isEnabled ? (
        <>
          <div className="field">
            <label htmlFor="helper-radius">Alert me for people within</label>
            <select id="helper-radius" value={radiusM} onChange={(e) => setRadius(Number(e.target.value))}>
              {[1000, 3000, 5000, 10_000, 20_000].map((m) => (
                <option key={m} value={m}>
                  {m / 1000} km
                </option>
              ))}
            </select>
          </div>
          <label className="checkbox-row">
            <input type="checkbox" checked={isTrained} onChange={(e) => setTrained(e.target.checked)} />
            <span>I have first-aid training</span>
          </label>
        </>
      ) : null}
      <div className="row">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Saving..." : "Save helper settings"}
        </button>
        {isEnabled && current?.enabled ? (
          <button type="button" className="btn btn-secondary" onClick={() => void shareLocation()}>
            📍 Share my location now
          </button>
        ) : null}
      </div>
      {current?.lastSeenAt ? <span className="muted small">Last location shared {timeAgo(current.lastSeenAt)}.</span> : null}
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* Security                                                             */
/* ------------------------------------------------------------------ */

function TwoFactorPanel() {
  const { refreshUser } = useAuth();
  const status = useAsync(() => authApi.twoFactorStatus(), []);
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);

  async function run(action: "disable" | "codes", event: FormEvent) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      if (action === "disable") {
        await authApi.twoFactorDisable(password, otp.trim());
        setMessage("Two-factor login is now off.");
        void refreshUser();
      } else {
        setCodes((await authApi.newRecoveryCodes(password, otp.trim())).recoveryCodes);
        setMessage("New backup codes created. The old ones no longer work. Save these now: they are shown only once.");
      }
      setPassword("");
      setOtp("");
      status.reload();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card settings-card">
      <h2>Two-factor login</h2>
      {status.loading && !status.data ? <Spinner label="Loading..." /> : null}
      {message ? <Notice kind="ok">{message}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}

      {status.data && !status.data.enabled ? (
        <>
          <p className="muted">Add a second step when you sign in: a 6-digit code from an authenticator app on your phone. It protects your account even if your password leaks.</p>
          <Link to="/two-factor-setup" className="btn btn-primary" style={{ justifySelf: "start" }}>
            Turn on two-factor login
          </Link>
        </>
      ) : null}

      {status.data?.enabled ? (
        <>
          <p className="muted">
            Two-factor login is ON. You have {status.data.recoveryCodesLeft} backup code{status.data.recoveryCodesLeft === 1 ? "" : "s"} left.
            {status.data.requiredForYou ? " It is required for your admin account." : ""}
          </p>
          <div className="stack">
            <div className="row">
              <div className="field grow">
                <label htmlFor="tf-password">Your password</label>
                <input id="tf-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
              </div>
              <div className="field grow">
                <label htmlFor="tf-otp">Code from your app (or a backup code)</label>
                <input id="tf-otp" type="text" autoComplete="one-time-code" value={otp} onChange={(e) => setOtp(e.target.value)} />
              </div>
            </div>
            <div className="row">
              <button type="button" className="btn btn-secondary" disabled={busy || !password || otp.trim().length < 6} onClick={(e) => void run("codes", e)}>
                Get new backup codes
              </button>
              {!status.data.requiredForYou ? (
                <button type="button" className="btn btn-danger" disabled={busy || !password || otp.trim().length < 6} onClick={(e) => void run("disable", e)}>
                  Turn off two-factor login
                </button>
              ) : null}
            </div>
          </div>
          {codes ? (
            <div className="recovery-grid">
              {codes.map((c) => (
                <span className="code-box" key={c}>
                  {c}
                </span>
              ))}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function PasswordPanel({ twoFactor }: { twoFactor: boolean }) {
  const { acceptSession } = useAuth();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [otp, setOtp] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    if (next.length < 10) return setError("The new password must be at least 10 characters long.");
    if (next !== confirm) return setError("The two new passwords do not match.");
    setBusy(true);
    try {
      const session = await authApi.changePassword({ currentPassword: current, newPassword: next, ...(twoFactor && otp.trim() ? { otp: otp.trim() } : {}) });
      acceptSession(session);
      setMessage("Password changed. You were signed out of your other devices.");
      setCurrent("");
      setNext("");
      setConfirm("");
      setOtp("");
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card settings-card" onSubmit={submit} noValidate>
      <h2>Change password</h2>
      {message ? <Notice kind="ok">{message}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
      <div className="field">
        <label htmlFor="pw-current">Current password</label>
        <input id="pw-current" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
      </div>
      <div className="field">
        <label htmlFor="pw-new">New password</label>
        <input id="pw-new" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required />
        <span className="hint">At least 10 characters. Avoid common passwords and your own name.</span>
      </div>
      <div className="field">
        <label htmlFor="pw-confirm">Confirm new password</label>
        <input id="pw-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
      </div>
      {twoFactor ? (
        <div className="field">
          <label htmlFor="pw-otp">Code from your authenticator app</label>
          <input id="pw-otp" type="text" autoComplete="one-time-code" value={otp} onChange={(e) => setOtp(e.target.value)} required />
        </div>
      ) : null}
      <button type="submit" className="btn btn-primary" disabled={busy || !current || !next}>
        {busy ? "Saving..." : "Change password"}
      </button>
    </form>
  );
}

function DevicesPanel() {
  const { logout } = useAuth();
  const sessions = useAsync(() => usersApi.sessions(), []);
  const [error, setError] = useState<string | null>(null);

  async function revoke(id: string) {
    try {
      await usersApi.revokeSession(id);
      sessions.reload();
    } catch (err) {
      setError(describeError(err));
    }
  }

  async function everywhere() {
    if (!window.confirm("Sign out of every device, including this one?")) return;
    try {
      await authApi.logoutAll();
    } catch {
      // Even if this fails, signing out here still happens below.
    }
    await logout();
  }

  return (
    <div className="card settings-card">
      <h2>Devices signed in</h2>
      {error ? <Notice kind="error">{error}</Notice> : null}
      {sessions.loading && !sessions.data ? <Spinner label="Loading..." /> : null}
      {sessions.data?.items.map((s) => (
        <div className="settings-row" key={s.id}>
          <div>
            <strong>{(s.device ?? "Unknown device").slice(0, 70)}</strong>
            <div className="muted small">
              {s.ipHint ? `${s.ipHint} · ` : ""}last active {timeAgo(s.lastActive)} ({formatDateTime(s.lastActive)})
            </div>
          </div>
          <button type="button" className="btn btn-secondary" onClick={() => void revoke(s.id)}>
            Sign out this device
          </button>
        </div>
      ))}
      <button type="button" className="btn btn-danger" style={{ justifySelf: "start" }} onClick={() => void everywhere()}>
        Sign out everywhere
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* My data                                                              */
/* ------------------------------------------------------------------ */

function DataSection() {
  const { logout } = useAuth();
  const [exportPassword, setExportPassword] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function download(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      const data = await usersApi.exportData(exportPassword);
      // The server's own export does not know collections yet, so they are fetched separately and added to the file here.
      let collections: unknown = [];
      try {
        collections = (await collectionsApi.exportMine()).collections;
      } catch {
        collections = [];
      }
      const file = { ...(data as Record<string, unknown>), collections };
      const blob = new Blob([JSON.stringify(file, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "emarksthespot-my-data.json";
      link.click();
      URL.revokeObjectURL(url);
      setMessage("Your data file was downloaded.");
      setExportPassword("");
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function deleteAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await usersApi.deleteAccount(deletePassword);
      await logout();
    } catch (err) {
      setError(describeError(err));
      setBusy(false);
    }
  }

  return (
    <>
      {message ? <Notice kind="ok">{message}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}

      <form className="card settings-card" onSubmit={download}>
        <h2>Download my data</h2>
        <p className="muted">Get a file with everything E Marks the Spot holds about you: your profile, marks and trails, collections, comments, likes, follows, contacts and hunt activity.</p>
        <div className="field">
          <label htmlFor="export-password">Your password</label>
          <input id="export-password" type="password" autoComplete="current-password" value={exportPassword} onChange={(e) => setExportPassword(e.target.value)} required />
        </div>
        <button type="submit" className="btn btn-secondary" style={{ justifySelf: "start" }} disabled={busy || !exportPassword}>
          Download my data
        </button>
      </form>

      <form className="card settings-card danger-zone" onSubmit={deleteAccount}>
        <h2>Delete my account</h2>
        <p className="muted">
          Your account and everything you shared is hidden at once, and you are signed out everywhere. After 30 days it is erased for good, including your photos. Admin
          accounts must be removed by a super admin.
        </p>
        <div className="field">
          <label htmlFor="delete-password">Your password</label>
          <input id="delete-password" type="password" autoComplete="current-password" value={deletePassword} onChange={(e) => setDeletePassword(e.target.value)} required />
        </div>
        <div className="field">
          <label htmlFor="delete-typed">Type DELETE to confirm</label>
          <input id="delete-typed" type="text" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
        </div>
        <button type="submit" className="btn btn-danger" style={{ justifySelf: "start" }} disabled={busy || typed !== "DELETE" || !deletePassword}>
          Delete my account
        </button>
      </form>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                 */
/* ------------------------------------------------------------------ */

export default function SettingsPage() {
  const [tab, setTab] = useState<TabId>("profile");
  const me = useAsync(() => usersApi.me(), []);

  if (me.loading && !me.data) return <Spinner label="Loading your settings..." />;
  if (me.error || !me.data) return <Notice kind="error">{me.error ?? "Your settings could not be loaded."}</Notice>;
  const profile = me.data.user;

  return (
    <>
      <PageHeader title="Settings" subtitle="Your profile, privacy, safety and security." />
      <Tabs<TabId> tabs={TABS} active={tab} onChange={setTab} />
      {tab === "profile" ? <ProfileSection key={profile.displayName + (profile.avatarUrl ?? "")} profile={profile} onChanged={me.reload} /> : null}
      {tab === "privacy" ? <PrivacySection profile={profile} onChanged={me.reload} /> : null}
      {tab === "safety" ? (
        <>
          <ContactsPanel />
          <HelperPanel />
        </>
      ) : null}
      {tab === "security" ? (
        <>
          <TwoFactorPanel />
          <PasswordPanel twoFactor={profile.twoFactorEnabled} />
          <DevicesPanel />
        </>
      ) : null}
      {tab === "data" ? <DataSection /> : null}
    </>
  );
}

// File: web/src/pages/settings.page.tsx
// End of file