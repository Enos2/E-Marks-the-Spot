/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/assistant.page.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The AI Assistant page (/assistant): four helpers powered by the Claude AI, in English or Swahili.
 *
 * DETAILED EXPLANATION:
 *   FOUR TABS
 *     ASK        a small chat that explains how to use E Marks the Spot (marks, privacy, trails, share links, hunts, the "I am lost" button, settings). It cannot do things for you; it tells
 *                you where to tap. Only the last 10 messages are sent each time and nothing is stored on the server.
 *     TRIP PLAN  a simple 1 to 5 day plan for a place, from your interests and budget.
 *     PLACE TIPS general tips for visiting a place (what to bring, respect, basic safety).
 *     HUNT IDEAS riddle-style checkpoint ideas for an organiser (what kind of safe public place could fit; the organiser chooses the real spot).
 *   LIMITS AND PRIVACY: the AI only receives the text typed on this page. It never receives your location, email or other people's data. Each request counts against a DAILY LIMIT
 *   shown at the top (the team can change it or switch the AI off). When the AI is off or the limit is used, the page says so plainly. Answers are plain text and may be wrong:
 *   for anything about safety, check locally, and in an emergency call 999 or 112.
 *   The "I am lost" calm guide is inside the red help button (bottom corner), not here.
 *
 * CONNECTS TO: lib/endpoints.ts (aiApi), styles/hunts.css (chat bubbles), components/ui.tsx.
 *
 * AI NOTE: Render AI answers as plain text only (white-space: pre-wrap), never as HTML.
 */
import { useState, type FormEvent } from "react";
import { Notice, PageHeader, Spinner, Tabs } from "../components/ui";
import { describeError } from "../lib/api";
import { aiApi, type Category, type Language } from "../lib/endpoints";
import { CATEGORY_LABEL, categoryEmoji } from "../lib/format";
import { useAsync } from "../lib/hooks";
import type { PageRoute } from "../lib/page-registry";
import "../styles/hunts.css";

export const route: PageRoute = { path: "/assistant", access: "auth", title: "AI Assistant", nav: { label: "Assistant", order: 60 } };

type TabId = "ask" | "trip" | "tips" | "ideas";
interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

function AskTab({ language, disabled, onUsed }: { language: Language; disabled: boolean; onUsed: () => void }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = text.trim();
    if (!content) return;
    const next: ChatMessage[] = [...messages, { role: "user", content }];
    setMessages(next);
    setText("");
    setError(null);
    setBusy(true);
    try {
      const reply = await aiApi.chat(next.slice(-10), language);
      setMessages([...next, { role: "assistant", content: reply.text }]);
      onUsed();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <div className="chat-box" aria-live="polite">
        {messages.length === 0 ? <p className="muted">Ask me anything about using E Marks the Spot. For example: "How do I share a private mark?"</p> : null}
        {messages.map((m, i) => (
          <div className={`chat-msg${m.role === "user" ? " mine" : ""}`} key={i}>
            <div className="chat-bubble pre-wrap">{m.content}</div>
          </div>
        ))}
        {busy ? <p className="muted small">Thinking...</p> : null}
      </div>
      {error ? <Notice kind="error">{error}</Notice> : null}
      <form className="row" onSubmit={(e) => void send(e)}>
        <input type="text" className="grow" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Type your question..." aria-label="Your question" disabled={disabled} />
        <button type="submit" className="btn btn-primary" disabled={busy || disabled || !text.trim()}>
          Ask
        </button>
        {messages.length > 0 ? (
          <button type="button" className="btn btn-ghost" onClick={() => setMessages([])}>
            New chat
          </button>
        ) : null}
      </form>
    </div>
  );
}

function TripTab({ language, disabled, onUsed }: { language: Language; disabled: boolean; onUsed: () => void }) {
  const [place, setPlace] = useState("");
  const [days, setDays] = useState(2);
  const [interests, setInterests] = useState("");
  const [budget, setBudget] = useState<"low" | "medium" | "high">("medium");
  const [plan, setPlan] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const list = interests.split(",").map((s) => s.trim().slice(0, 30)).filter(Boolean).slice(0, 6);
      setPlan((await aiApi.tripPlan({ place: place.trim(), days, interests: list, budget, language })).plan);
      onUsed();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <form className="card stack" onSubmit={submit}>
        {error ? <Notice kind="error">{error}</Notice> : null}
        <div className="field">
          <label htmlFor="trip-place">Where to?</label>
          <input id="trip-place" type="text" maxLength={160} value={place} onChange={(e) => setPlace(e.target.value)} placeholder="Diani Beach, Kisii, Hell's Gate..." required />
        </div>
        <div className="row">
          <div className="field grow">
            <label htmlFor="trip-days">Days</label>
            <select id="trip-days" value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {[1, 2, 3, 4, 5].map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
          <div className="field grow">
            <label htmlFor="trip-budget">Budget</label>
            <select id="trip-budget" value={budget} onChange={(e) => setBudget(e.target.value as typeof budget)}>
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </select>
          </div>
        </div>
        <div className="field">
          <label htmlFor="trip-interests">Interests (comma separated, optional)</label>
          <input id="trip-interests" type="text" value={interests} onChange={(e) => setInterests(e.target.value)} placeholder="hiking, food, wildlife" />
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy || disabled || place.trim().length < 2}>
          {busy ? "Planning..." : "Plan my trip"}
        </button>
      </form>
      {plan ? (
        <div className="card">
          <p className="pre-wrap" style={{ margin: 0 }}>{plan}</p>
        </div>
      ) : null}
    </div>
  );
}

function TipsTab({ language, disabled, onUsed }: { language: Language; disabled: boolean; onUsed: () => void }) {
  const [place, setPlace] = useState("");
  const [category, setCategory] = useState<Category | "">("");
  const [notes, setNotes] = useState("");
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      setText(
        (
          await aiApi.placeTips({
            placeName: place.trim(),
            ...(category ? { category } : {}),
            ...(notes.trim() ? { visitorNotes: notes.trim() } : {}),
            language,
          })
        ).text,
      );
      onUsed();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <form className="card stack" onSubmit={submit}>
        {error ? <Notice kind="error">{error}</Notice> : null}
        <div className="field">
          <label htmlFor="tips-place">Place</label>
          <input id="tips-place" type="text" maxLength={160} value={place} onChange={(e) => setPlace(e.target.value)} required />
        </div>
        <div className="field">
          <label htmlFor="tips-category">Type of place (optional)</label>
          <select id="tips-category" value={category} onChange={(e) => setCategory(e.target.value as Category | "")}>
            <option value="">Not sure</option>
            {(Object.keys(CATEGORY_LABEL) as Category[]).map((c) => (
              <option key={c} value={c}>
                {categoryEmoji(c)} {CATEGORY_LABEL[c]}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="tips-notes">Anything else? (optional)</label>
          <input id="tips-notes" type="text" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Going with kids, rainy season..." />
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy || disabled || place.trim().length < 2}>
          {busy ? "Thinking..." : "Get tips"}
        </button>
      </form>
      {text ? (
        <div className="card">
          <p className="pre-wrap" style={{ margin: 0 }}>{text}</p>
          <p className="muted small" style={{ marginBottom: 0 }}>These are general tips. Check opening hours, prices and conditions locally.</p>
        </div>
      ) : null}
    </div>
  );
}

function IdeasTab({ language, disabled, onUsed }: { language: Language; disabled: boolean; onUsed: () => void }) {
  const [theme, setTheme] = useState("");
  const [area, setArea] = useState("");
  const [count, setCount] = useState(5);
  const [difficulty, setDifficulty] = useState<"easy" | "medium" | "hard">("easy");
  const [ideas, setIdeas] = useState<Array<{ title: string; clue: string; tip: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      setIdeas((await aiApi.huntIdeas({ theme: theme.trim(), ...(area.trim() ? { areaDescription: area.trim() } : {}), count, difficulty, language })).ideas);
      onUsed();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <form className="card stack" onSubmit={submit}>
        <Notice kind="warn">The AI does not know your real area. Use ideas as inspiration and always choose safe, legal public places yourself.</Notice>
        {error ? <Notice kind="error">{error}</Notice> : null}
        <div className="field">
          <label htmlFor="ideas-theme">Theme</label>
          <input id="ideas-theme" type="text" maxLength={120} value={theme} onChange={(e) => setTheme(e.target.value)} placeholder="Kenyan history, nature walk, street food..." required />
        </div>
        <div className="field">
          <label htmlFor="ideas-area">About the area (optional)</label>
          <input id="ideas-area" type="text" maxLength={300} value={area} onChange={(e) => setArea(e.target.value)} placeholder="A public park with a lake and a market nearby" />
        </div>
        <div className="row">
          <div className="field grow">
            <label htmlFor="ideas-count">How many ideas</label>
            <select id="ideas-count" value={count} onChange={(e) => setCount(Number(e.target.value))}>
              {[3, 5, 8].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
          <div className="field grow">
            <label htmlFor="ideas-difficulty">Difficulty</label>
            <select id="ideas-difficulty" value={difficulty} onChange={(e) => setDifficulty(e.target.value as typeof difficulty)}>
              <option value="easy">Easy</option>
              <option value="medium">Medium</option>
              <option value="hard">Hard</option>
            </select>
          </div>
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy || disabled || theme.trim().length < 2}>
          {busy ? "Thinking..." : "Get ideas"}
        </button>
      </form>
      {ideas.map((idea) => (
        <div className="card stack" key={idea.title + idea.clue}>
          <strong>{idea.title}</strong>
          <p className="pre-wrap" style={{ margin: 0 }}>{idea.clue}</p>
          <span className="muted small">{idea.tip}</span>
          <div>
            <button type="button" className="btn btn-secondary" onClick={() => void navigator.clipboard.writeText(`${idea.title}\n${idea.clue}`)}>
              Copy
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

export default function AssistantPage() {
  const status = useAsync(() => aiApi.status(), []);
  const [tab, setTab] = useState<TabId>("ask");
  const [language, setLanguage] = useState<Language>("en");

  if (status.loading && !status.data) return <Spinner label="Waking up the assistant..." />;
  const available = status.data?.available ?? false;
  const disabled = !available || (status.data?.remaining ?? 0) <= 0;

  return (
    <>
      <PageHeader
        title="AI Assistant"
        subtitle="Helpful, but not perfect: answers may be wrong. In an emergency call 999 or 112."
        actions={
          <div className="field">
            <label htmlFor="ai-language">Language</label>
            <select id="ai-language" value={language} onChange={(e) => setLanguage(e.target.value as Language)}>
              <option value="en">English</option>
              <option value="sw">Kiswahili</option>
            </select>
          </div>
        }
      />
      {status.error ? <Notice kind="error">{status.error}</Notice> : null}
      {status.data ? (
        available ? (
          <Notice kind={status.data.remaining > 0 ? "info" : "warn"}>
            {status.data.remaining > 0
              ? `You can ask ${status.data.remaining} more thing${status.data.remaining === 1 ? "" : "s"} today (limit ${status.data.dailyLimit} a day).`
              : "You have used today's limit. It resets tomorrow."}
          </Notice>
        ) : (
          <Notice kind="warn">The AI assistant is not available right now.</Notice>
        )
      ) : null}

      <div style={{ height: 14 }} />
      <Tabs<TabId>
        tabs={[
          { id: "ask", label: "Ask" },
          { id: "trip", label: "Trip plan" },
          { id: "tips", label: "Place tips" },
          { id: "ideas", label: "Hunt ideas" },
        ]}
        active={tab}
        onChange={setTab}
      />
      {tab === "ask" ? <AskTab language={language} disabled={disabled} onUsed={status.reload} /> : null}
      {tab === "trip" ? <TripTab language={language} disabled={disabled} onUsed={status.reload} /> : null}
      {tab === "tips" ? <TipsTab language={language} disabled={disabled} onUsed={status.reload} /> : null}
      {tab === "ideas" ? <IdeasTab language={language} disabled={disabled} onUsed={status.reload} /> : null}
    </>
  );
}

// File: web/src/pages/assistant.page.tsx
// End of file