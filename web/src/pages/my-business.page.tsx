/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/my-business.page.tsx
 * STATUS: UPDATED FILE - each non-suspended listing now has a "Logo and photos" section (components/BusinessImageManager.tsx).
 *
 * PURPOSE:
 *   The "My places" page (/business/manage): create and manage listings for your business, see their review status, upload a logo and photos, and ask for a "Sponsored by" label on your open hunts.
 *
 * DETAILED EXPLANATION:
 *   - LIST: your listings (up to 3) with a status chip: Waiting for review, Live (with the date the listing period ends), Needs changes (with the moderator's note, edit and save to resubmit) or
 *     Suspended (with the reason; contact the team).
 *   - FORM: name, kind, description, address, opening hours, phone, website and the map point. "Use my current location" reads the GPS only when you press it and fills the point (stand at the
 *     business); you can also type the coordinates. The point is PUBLIC (customers use it for directions).
 *   - PICTURES: a logo and up to 4 photos per listing. A moderator checks each picture before the public sees it; the status of each is shown.
 *   - HOW IT WORKS: submitting is free. A moderator reviews the listing and, when approved, sets how long it is listed. Changing the name, kind, description, website, phone or location of a live listing
 *     sends it back for review; address and opening hours can be changed freely.
 *   - SPONSORED HUNTS (only for a live listing): choose one of your OPEN hunts and a short message; a moderator approves the label. Requests and their status are listed; you can withdraw one.
 *   - Your listing is never mixed into feeds, and nobody can pay to hide the "Featured" or "Sponsored" labels.
 *
 * CONNECTS TO: lib/business-api.ts, components/BusinessImageManager.tsx, lib/hooks.ts (getBrowserPosition), lib/format.ts, components/ui.tsx.
 */
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import BusinessImageManager from "../components/BusinessImageManager";
import { EmptyState, Notice, PageHeader, Spinner } from "../components/ui";
import { describeError } from "../lib/api";
import {
  BUSINESS_CATEGORY_EMOJI,
  BUSINESS_CATEGORY_LABEL,
  businessApi,
  type BusinessCategory,
  type BusinessInput,
  type MyBusiness,
  type Sponsorship,
} from "../lib/business-api";
import { formatDate } from "../lib/format";
import { getBrowserPosition, useAsync } from "../lib/hooks";
import type { PageRoute } from "../lib/page-registry";
import "../styles/pages.css";

export const route: PageRoute = { path: "/business/manage", access: "auth", title: "My places" };

const CATEGORIES = Object.keys(BUSINESS_CATEGORY_LABEL) as BusinessCategory[];

interface FormState {
  name: string;
  category: BusinessCategory;
  description: string;
  addressText: string;
  openingHours: string;
  phone: string;
  website: string;
  lat: string;
  lng: string;
}

const EMPTY: FormState = { name: "", category: "food", description: "", addressText: "", openingHours: "", phone: "", website: "", lat: "", lng: "" };

function statusChip(b: MyBusiness) {
  const live = b.status === "approved" && b.listedUntil !== null && new Date(b.listedUntil).getTime() > Date.now();
  if (b.status === "pending") return <span className="badge badge-warn">Waiting for review</span>;
  if (b.status === "rejected") return <span className="badge badge-danger">Needs changes</span>;
  if (b.status === "suspended") return <span className="badge badge-danger">Suspended</span>;
  if (live) return <span className="badge">Live until {formatDate(b.listedUntil!)}</span>;
  return <span className="badge badge-neutral">Approved, listing period ended</span>;
}

function Sponsorships({ business }: { business: MyBusiness }) {
  const list = useAsync(() => businessApi.sponsorships(business.id), [business.id]);
  const hunts = useAsync(() => businessApi.myHunts(), []);
  const [huntId, setHuntId] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await businessApi.requestSponsor(business.id, huntId, text.trim() || undefined);
      setMessage(result.message);
      setHuntId("");
      setText("");
      list.reload();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function withdraw(item: Sponsorship) {
    try {
      await businessApi.withdrawSponsor(item.huntId);
      list.reload();
    } catch (err) {
      setError(describeError(err));
    }
  }

  return (
    <div className="stack" style={{ borderTop: "1px solid var(--border)", paddingTop: 12 }}>
      <strong>Sponsored treasure hunts</strong>
      <span className="muted small">Add "Sponsored by {business.name}" to an open hunt you created. A moderator approves the label.</span>
      {message ? <Notice kind="ok">{message}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
      {list.data?.items.map((s) => (
        <div className="settings-row" key={s.huntId}>
          <div>
            <Link to={`/hunts/${s.huntId}`}>{s.title}</Link> <span className={`badge ${s.status === "approved" ? "" : "badge-neutral"}`}>{s.status}</span>
            {s.message ? <div className="muted small">{s.message}</div> : null}
          </div>
          <button type="button" className="btn btn-ghost" onClick={() => void withdraw(s)}>
            Withdraw
          </button>
        </div>
      ))}
      <form className="row" onSubmit={send}>
        <div className="field grow">
          <label htmlFor={`sp-hunt-${business.id}`}>Your open hunt</label>
          <select id={`sp-hunt-${business.id}`} value={huntId} onChange={(e) => setHuntId(e.target.value)} required>
            <option value="">Choose a hunt...</option>
            {hunts.data?.items.map((h) => (
              <option key={h.id} value={h.id}>
                {h.title} ({h.status})
              </option>
            ))}
          </select>
        </div>
        <div className="field grow">
          <label htmlFor={`sp-msg-${business.id}`}>Short message (optional)</label>
          <input id={`sp-msg-${business.id}`} type="text" maxLength={200} value={text} onChange={(e) => setText(e.target.value)} placeholder="Free coffee for everyone who finishes" />
        </div>
        <button type="submit" className="btn btn-secondary" disabled={busy || !huntId}>
          Ask for the label
        </button>
      </form>
      {hunts.data && hunts.data.items.length === 0 ? <span className="muted small">You have no open hunts yet. <Link to="/hunts/new">Create one</Link>.</span> : null}
    </div>
  );
}

export default function MyBusinessPage() {
  const mine = useAsync(() => businessApi.mine(), []);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!mine.data || editing === null || editing === "new") return;
    const b = mine.data.items.find((x) => x.id === editing);
    if (b) {
      setForm({
        name: b.name,
        category: b.category,
        description: b.description,
        addressText: b.addressText ?? "",
        openingHours: b.openingHours ?? "",
        phone: b.phone ?? "",
        website: b.website ?? "",
        lat: String(b.lat),
        lng: String(b.lng),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  function startNew() {
    setForm(EMPTY);
    setEditing("new");
    setMessage(null);
    setError(null);
  }

  async function useHere() {
    setError(null);
    try {
      const pos = await getBrowserPosition();
      setForm((f) => ({ ...f, lat: pos.lat.toFixed(6), lng: pos.lng.toFixed(6) }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read your location.");
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    const lat = Number(form.lat);
    const lng = Number(form.lng);
    if (!form.lat || !form.lng || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return setError("Please set the place on the map: press 'Use my current location' while you are there, or type the latitude and longitude.");
    }
    const input: BusinessInput = {
      name: form.name.trim(),
      category: form.category,
      description: form.description,
      addressText: form.addressText,
      lat,
      lng,
      phone: form.phone,
      website: form.website,
      openingHours: form.openingHours,
    };
    setBusy(true);
    try {
      const result = editing === "new" ? await businessApi.create(input) : await businessApi.update(editing as string, input);
      setMessage(result.message);
      setEditing(null);
      mine.reload();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(b: MyBusiness) {
    if (!window.confirm(`Delete the listing "${b.name}"? This cannot be undone.`)) return;
    try {
      await businessApi.remove(b.id);
      setMessage("Listing deleted.");
      mine.reload();
    } catch (err) {
      setError(describeError(err));
    }
  }

  const set = (key: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [key]: e.target.value }));

  return (
    <>
      <PageHeader
        title="My places"
        subtitle="List your business in Places and sponsor treasure hunts."
        actions={
          <div className="row">
            <Link to="/places" className="btn btn-secondary">
              See Places
            </Link>
            <button type="button" className="btn btn-primary" onClick={startNew} disabled={(mine.data?.items.length ?? 0) >= 3}>
              Add a place
            </button>
          </div>
        }
      />
      {message ? <Notice kind="ok">{message}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}

      <div className="card settings-card">
        <h2>How listing works</h2>
        <p className="muted" style={{ margin: 0 }}>
          Submitting is free. A moderator checks the listing and, when approved, sets how long it stays listed (the team will contact you about the listing period). Changing the name, kind,
          description, website, phone or location of a live listing sends it back for review; address and opening hours can be changed freely. You can add a logo and up to 4 photos, which a moderator
          checks before the public sees them. Your listing is shown only in Places, never in feeds, and nobody can pay to hide the "Featured" or "Sponsored" labels. Nothing records who looks at your listing.
        </p>
      </div>

      {mine.loading && !mine.data ? <Spinner label="Loading..." /> : null}
      {mine.data && mine.data.items.length === 0 && editing === null ? (
        <EmptyState icon="🏪" title="You have no listings yet">
          Add your business to reach explorers and travellers.
        </EmptyState>
      ) : null}

      {editing !== null ? (
        <form className="card settings-card" onSubmit={save}>
          <h2>{editing === "new" ? "Add a place" : "Edit your place"}</h2>
          <div className="field">
            <label htmlFor="bz-name">Name</label>
            <input id="bz-name" type="text" required minLength={2} maxLength={80} value={form.name} onChange={set("name")} />
          </div>
          <div className="field">
            <label htmlFor="bz-cat">Kind of place</label>
            <select id="bz-cat" value={form.category} onChange={set("category")}>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {BUSINESS_CATEGORY_EMOJI[c]} {BUSINESS_CATEGORY_LABEL[c]}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="bz-desc">Description (up to 1000 characters)</label>
            <textarea id="bz-desc" rows={4} maxLength={1000} value={form.description} onChange={set("description")} />
          </div>
          <div className="field">
            <label htmlFor="bz-addr">Address or directions</label>
            <input id="bz-addr" type="text" maxLength={200} value={form.addressText} onChange={set("addressText")} placeholder="Along Ngong Road, opposite the petrol station" />
          </div>
          <div className="field">
            <label htmlFor="bz-hours">Opening hours</label>
            <textarea id="bz-hours" rows={2} maxLength={300} value={form.openingHours} onChange={set("openingHours")} placeholder="Mon to Sat 8:00 to 20:00" />
          </div>
          <div className="row">
            <div className="field grow">
              <label htmlFor="bz-phone">Phone</label>
              <input id="bz-phone" type="tel" value={form.phone} onChange={set("phone")} placeholder="0712 345 678" />
            </div>
            <div className="field grow">
              <label htmlFor="bz-web">Website</label>
              <input id="bz-web" type="text" value={form.website} onChange={set("website")} placeholder="www.example.co.ke" />
            </div>
          </div>
          <div className="stack">
            <strong>Where is it? (public: customers use it for directions)</strong>
            <div className="row">
              <button type="button" className="btn btn-secondary" onClick={() => void useHere()}>
                📍 Use my current location
              </button>
              <div className="field">
                <label htmlFor="bz-lat">Latitude</label>
                <input id="bz-lat" type="text" inputMode="decimal" value={form.lat} onChange={set("lat")} />
              </div>
              <div className="field">
                <label htmlFor="bz-lng">Longitude</label>
                <input id="bz-lng" type="text" inputMode="decimal" value={form.lng} onChange={set("lng")} />
              </div>
            </div>
            <span className="muted small">The location is read only when you press the button, and only to fill these two boxes.</span>
          </div>
          <div className="row">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? "Saving..." : editing === "new" ? "Submit for review" : "Save"}
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {mine.data?.items.map((b) => (
        <div className="card settings-card" key={b.id}>
          <div className="spread">
            <div>
              <strong>
                {BUSINESS_CATEGORY_EMOJI[b.category]} {b.name}
              </strong>{" "}
              {statusChip(b)} {b.featured ? <span className="badge">Featured</span> : null}
              <div className="muted small">{BUSINESS_CATEGORY_LABEL[b.category]}</div>
            </div>
            <div className="row">
              {b.status === "approved" ? (
                <Link to={`/places/${b.slug}`} className="btn btn-secondary">
                  View
                </Link>
              ) : null}
              {b.status !== "suspended" ? (
                <button type="button" className="btn btn-secondary" onClick={() => { setEditing(b.id); setMessage(null); setError(null); }}>
                  Edit
                </button>
              ) : null}
              <button type="button" className="btn btn-ghost" onClick={() => void remove(b)}>
                Delete
              </button>
            </div>
          </div>
          {b.reviewNote && (b.status === "rejected" || b.status === "suspended") ? <Notice kind="warn">Moderator's note: {b.reviewNote}</Notice> : null}
          {b.status !== "suspended" ? <BusinessImageManager businessId={b.id} businessName={b.name} /> : null}
          {b.status === "approved" && b.listedUntil && new Date(b.listedUntil).getTime() > Date.now() ? <Sponsorships business={b} /> : null}
        </div>
      ))}
    </>
  );
}

// File: web/src/pages/my-business.page.tsx
// End of file