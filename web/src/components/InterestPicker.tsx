/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/InterestPicker.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The "What do you enjoy?" card: the member picks the kinds of places and topics they like, so the feed is useful from the very first day.
 *
 * DETAILED EXPLANATION:
 *   TWO MODES
 *     prompt     shown on Home ONLY to a member who has no learned interests, no picks and has not skipped yet. They tick categories (and may type a few tags), then "Save my picks" or
 *                "Not now". After either, the card disappears for good.
 *     settings   always shown on the "My feed" page: the member can change their picks at any time (an empty selection clears them).
 *   Picks count like learned interests (a pick weighs at least as much as a strong liking), are visible only to the member, and are kept when the member presses "Forget what the feed
 *   learned". Tags are typed with or without a # and separated by spaces or commas (up to 10, letters, digits, dash and underscore).
 *   `onSaved` lets the page reload its feed after saving.
 *
 * CONNECTS TO: lib/feed-api.ts, lib/format.ts, components/ui.tsx.
 */
import { useEffect, useState } from "react";
import { describeError } from "../lib/api";
import { feedApi } from "../lib/feed-api";
import { CATEGORY_LABEL, categoryEmoji } from "../lib/format";
import { useAsync } from "../lib/hooks";
import { Notice } from "./ui";

const CATEGORY_KEYS = Object.keys(CATEGORY_LABEL);

function parseTags(text: string): string[] {
  const tags = text
    .toLowerCase()
    .split(/[\s,]+/)
    .map((t) => t.replace(/^#/, ""))
    .filter((t) => /^[a-z0-9][a-z0-9_-]{0,29}$/.test(t));
  return [...new Set(tags)].slice(0, 10);
}

export default function InterestPicker({ mode, onSaved }: { mode: "prompt" | "settings"; onSaved?: () => void }) {
  const state = useAsync(() => feedApi.interests.get(), []);
  const [categories, setCategories] = useState<string[]>([]);
  const [tagText, setTagText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    if (state.data) {
      setCategories(state.data.explicit.categories);
      setTagText(state.data.explicit.tags.map((t) => `#${t}`).join(" "));
    }
  }, [state.data]);

  if (!state.data) return null;
  if (mode === "prompt" && (!state.data.needsPicker || hidden)) return null;

  function toggle(key: string) {
    setCategories((previous) => (previous.includes(key) ? previous.filter((c) => c !== key) : [...previous, key]));
  }

  async function save() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await feedApi.interests.setExplicit({ categories, tags: parseTags(tagText) });
      setMessage("Saved. Your feed will use your picks.");
      setHidden(true);
      state.reload();
      onSaved?.();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  async function skip() {
    setBusy(true);
    try {
      await feedApi.interests.skip();
      setHidden(true);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card settings-card" aria-label="What do you enjoy?">
      <h2>{mode === "prompt" ? "What do you enjoy?" : "Your picks"}</h2>
      <p className="muted" style={{ margin: 0 }}>
        {mode === "prompt"
          ? "Pick a few things you like and your Home feed will be better from day one. You can change this any time in Settings."
          : "Pick the kinds of places you like. They count like things you liked, and stay until you change them."}
      </p>
      {error ? <Notice kind="error">{error}</Notice> : null}
      {message && mode === "settings" ? <Notice kind="ok">{message}</Notice> : null}
      <div className="row">
        {CATEGORY_KEYS.map((key) => (
          <button
            type="button"
            key={key}
            className={`chip${categories.includes(key) ? " active" : ""}`}
            aria-pressed={categories.includes(key)}
            onClick={() => toggle(key)}
            style={categories.includes(key) ? { background: "var(--brand)", color: "var(--on-brand)", borderColor: "var(--brand)" } : undefined}
          >
            {categoryEmoji(key)} {CATEGORY_LABEL[key]}
          </button>
        ))}
      </div>
      <div className="field">
        <label htmlFor="picker-tags">Topics you like (optional, up to 10)</label>
        <input id="picker-tags" type="text" value={tagText} onChange={(e) => setTagText(e.target.value)} placeholder="#hiking #coffee #sunsets" />
      </div>
      <div className="row">
        <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy}>
          {busy ? "Saving..." : mode === "prompt" ? "Save my picks" : "Save"}
        </button>
        {mode === "prompt" ? (
          <button type="button" className="btn btn-ghost" onClick={() => void skip()} disabled={busy}>
            Not now
          </button>
        ) : null}
      </div>
    </section>
  );
}

// File: web/src/components/InterestPicker.tsx
// End of file