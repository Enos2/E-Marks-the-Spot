/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/components/hunts/ChatPanel.tsx
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   The group chat of a treasure hunt: all active players, organisers and the creator talk in one room.
 *
 * DETAILED EXPLANATION:
 *   - The newest 50 messages load first; "Load earlier messages" goes further back. New messages arrive by checking the server every 5 seconds while the tab is visible
 *     (no connection is kept open, so it works on any network). Your own messages are on the right.
 *   - Sending: up to 1000 characters. When the AI helper is switched on, the server screens messages against the community rules and refuses rude ones with an explanation.
 *   - Deleting: you can delete your own messages; organisers and the creator can delete anyone's. People who blocked you (or whom you blocked) do not appear.
 *   - The box scrolls to the newest message unless you scrolled up to read older ones.
 *
 * CONNECTS TO: lib/endpoints.ts (huntsApi.chat / sendChat / deleteChat), lib/hooks.ts (useInterval), components/ui.tsx.
 *
 * AI NOTE: Message text is shown as plain text only. Message ids are numbers sent as text; compare them with Number().
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { describeError } from "../../lib/api";
import { huntsApi, type HuntMessage } from "../../lib/endpoints";
import { timeAgo } from "../../lib/format";
import { useInterval } from "../../lib/hooks";
import { Avatar, Notice, Spinner } from "../ui";
import "../../styles/hunts.css";

const byId = (a: HuntMessage, b: HuntMessage): number => Number(a.id) - Number(b.id);

export default function ChatPanel({ huntId, canModerate }: { huntId: string; canModerate: boolean }) {
  const [messages, setMessages] = useState<HuntMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [hasEarlier, setHasEarlier] = useState(false);
  const lastId = useRef<string | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const stick = useRef(true);

  function merge(incoming: HuntMessage[]) {
    setMessages((previous) => {
      const seen = new Set(previous.map((m) => m.id));
      const fresh = incoming.filter((m) => !seen.has(m.id));
      return fresh.length === 0 ? previous : [...previous, ...fresh].sort(byId);
    });
  }

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    huntsApi
      .chat(huntId, { limit: 50 })
      .then((page) => {
        if (cancelled) return;
        setMessages(page.items);
        lastId.current = page.latestId;
        setHasEarlier(page.items.length >= 50);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(describeError(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [huntId]);

  async function poll() {
    if (document.hidden) return;
    try {
      const page = await huntsApi.chat(huntId, { after: lastId.current ?? 0, limit: 100 });
      if (page.items.length > 0) {
        merge(page.items);
        lastId.current = page.latestId ?? lastId.current;
      }
    } catch {
      // A missed check is fine; the next one will catch up.
    }
  }

  useInterval(() => void poll(), 5000);

  useEffect(() => {
    const box = boxRef.current;
    if (box && stick.current) box.scrollTop = box.scrollHeight;
  }, [messages]);

  async function loadEarlier() {
    const first = messages[0];
    if (!first) return;
    try {
      const page = await huntsApi.chat(huntId, { before: first.id, limit: 50 });
      setMessages((previous) => [...page.items, ...previous].sort(byId));
      setHasEarlier(page.items.length >= 50);
    } catch (err) {
      setError(describeError(err));
    }
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = text.trim();
    if (!body) return;
    setSending(true);
    setError(null);
    try {
      await huntsApi.sendChat(huntId, body);
      setText("");
      stick.current = true;
      await poll();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setSending(false);
    }
  }

  async function remove(id: string) {
    try {
      await huntsApi.deleteChat(huntId, id);
      setMessages((previous) => previous.filter((m) => m.id !== id));
    } catch (err) {
      setError(describeError(err));
    }
  }

  if (loading) return <Spinner label="Opening the chat..." />;

  return (
    <div className="stack">
      {error ? <Notice kind="error">{error}</Notice> : null}
      {hasEarlier ? (
        <button type="button" className="btn btn-ghost" onClick={() => void loadEarlier()}>
          Load earlier messages
        </button>
      ) : null}
      <div
        className="chat-box"
        ref={boxRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
        aria-live="polite"
      >
        {messages.length === 0 ? <p className="muted">No messages yet. Say hello to your team!</p> : null}
        {messages.map((m) => (
          <div className={`chat-msg${m.isMine ? " mine" : ""}`} key={m.id}>
            {!m.isMine ? <Avatar person={m.author} size={28} /> : null}
            <div className="chat-bubble">
              {!m.isMine ? <strong className="small">{m.author.displayName}</strong> : null}
              <div className="pre-wrap">{m.body}</div>
              <small>
                {timeAgo(m.createdAt)}
                {m.isMine || canModerate ? (
                  <>
                    {" · "}
                    <button type="button" className="link-btn" onClick={() => void remove(m.id)} style={{ color: "inherit" }}>
                      delete
                    </button>
                  </>
                ) : null}
              </small>
            </div>
          </div>
        ))}
      </div>
      <form className="row" onSubmit={(e) => void send(e)}>
        <input type="text" className="grow" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a message..." aria-label="Message" />
        <button type="submit" className="btn btn-primary" disabled={sending || !text.trim()}>
          Send
        </button>
      </form>
    </div>
  );
}

// File: web/src/components/hunts/ChatPanel.tsx
// End of file