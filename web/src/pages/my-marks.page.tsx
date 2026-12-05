/**
 * PROJECT: E Marks the Spot
 * FILE: web/src/pages/notifications.page.tsx
 * STATUS: UPDATED FILE - adds a "Notification settings" button in the page header (opens /settings/notifications).
 *
 * PURPOSE:
 *   The Activity page (/notifications): the member's notifications (likes, comments, replies, reshares, followers, hunt invitations and news, help alerts,
 *   moderation notices) and their pending follow requests.
 *
 * DETAILED EXPLANATION:
 *   - FOLLOW REQUESTS (for members who approve followers first) appear at the top with "Accept" and "Decline".
 *   - TABS "All" and "Unread". Unread items have a dot and a tinted background. Opening an item marks it read and takes the member to what it is about
 *     (a mark, or a hunt) when the notification carries one. "Mark all as read" clears the lot; the small cross removes one item.
 *   - "Notification settings" opens the page where the member chooses which kinds of notifications they receive (safety notices cannot be switched off).
 *   - Lists load 20 at a time with "Load more". The red number on the bell in the top bar refreshes every minute and after you act here.
 *   - Notification texts never contain exact coordinates or private details; they are short messages created by the server.
 *   The page appears in the menu as "Activity" and is the Activity button of the phone's bottom bar.
 *
 * CONNECTS TO: lib/endpoints.ts (usersApi notifications, socialApi follow requests), components/ui.tsx, lib/format.ts, pages/notification-settings.page.tsx.
 *
 * AI NOTE: Notification "type" values are machine names such as mark.liked or hunt.invite; unknown types fall back to a bell icon.
 */
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Avatar, EmptyState, LoadMore, Notice, PageHeader, Spinner, Tabs } from "../components/ui";
import { describeError } from "../lib/api";
import { socialApi, usersApi, type NotificationItem } from "../lib/endpoints";
import { timeAgo } from "../lib/format";
import { useAsync } from "../lib/hooks";
import type { PageRoute } from "../lib/page-registry";
import "../styles/pages.css";

export const route: PageRoute = { path: "/notifications", access: "auth", title: "Activity", nav: { label: "Activity", order: 50 } };

type TabId = "all" | "unread";

function iconFor(type: string): string {
  if (type === "mark.liked") return "❤️";
  if (type === "mark.commented" || type === "comment.replied") return "💬";
  if (type === "mark.reshared") return "🔁";
  if (type.startsWith("follow.")) return "👤";
  if (type.startsWith("hunt.")) return "🗺️";
  if (type.startsWith("help.")) return "🆘";
  if (type.startsWith("moderation.")) return "🛡️";
  return "🔔";
}

function targetFor(n: NotificationItem): string | null {
  const markId = n.data["markId"];
  if (typeof markId === "string") return `/marks/${markId}`;
  const huntId = n.data["huntId"];
  if (typeof huntId === "string") return `/hunts/${huntId}`;
  return null;
}

function FollowRequests() {
  const requests = useAsync(() => socialApi.followRequests({ limit: 20 }), []);
  const [error, setError] = useState<string | null>(null);

  async function answer(userId: string, accept: boolean) {
    setError(null);
    try {
      if (accept) await socialApi.acceptRequest(userId);
      else await socialApi.rejectRequest(userId);
      requests.reload();
    } catch (err) {
      setError(describeError(err));
    }
  }

  if (!requests.data || requests.data.items.length === 0) return null;
  return (
    <section className="card" style={{ marginBottom: 20 }}>
      <h2 style={{ marginTop: 0, fontSize: "1.1rem" }}>Follow requests</h2>
      {error ? <Notice kind="error">{error}</Notice> : null}
      {requests.data.items.map((p) => (
        <div className="person-row" key={p.id}>
          <Avatar person={p} size={42} />
          <div style={{ flex: 1 }}>
            <Link to={`/u/${p.username}`}>
              <strong>{p.displayName}</strong>
            </Link>
            <div className="muted small">@{p.username} wants to follow you</div>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => void answer(p.id, true)}>
            Accept
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => void answer(p.id, false)}>
            Decline
          </button>
        </div>
      ))}
    </section>
  );
}

export default function NotificationsPage() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<TabId>("all");
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load(cursor?: string) {
    setLoading(true);
    try {
      const page = await usersApi.notifications({ limit: 20, unreadOnly: tab === "unread", ...(cursor ? { cursor } : {}) });
      setItems((previous) => (cursor ? [...previous, ...page.items] : page.items));
      setNext(page.nextCursor);
      setError(null);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  async function open(n: NotificationItem) {
    if (!n.read) {
      setItems((previous) => previous.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
      usersApi.markRead({ ids: [n.id] }).catch(() => undefined);
    }
    const target = targetFor(n);
    if (target) navigate(target);
  }

  async function markAll() {
    try {
      await usersApi.markRead({ all: true });
      setItems((previous) => previous.map((x) => ({ ...x, read: true })));
      if (tab === "unread") setItems([]);
    } catch (err) {
      setError(describeError(err));
    }
  }

  async function remove(id: string) {
    try {
      await usersApi.deleteNotification(id);
      setItems((previous) => previous.filter((x) => x.id !== id));
    } catch (err) {
      setError(describeError(err));
    }
  }

  return (
    <>
      <PageHeader
        title="Activity"
        subtitle="What is happening around your marks."
        actions={
          <div className="row">
            <Link to="/settings/notifications" className="btn btn-ghost">
              ⚙️ Notification settings
            </Link>
            <button type="button" className="btn btn-secondary" onClick={() => void markAll()} disabled={items.every((n) => n.read)}>
              Mark all as read
            </button>
          </div>
        }
      />

      <FollowRequests />

      <Tabs<TabId>
        tabs={[
          { id: "all", label: "All" },
          { id: "unread", label: "Unread" },
        ]}
        active={tab}
        onChange={setTab}
      />

      {error ? <Notice kind="error">{error}</Notice> : null}
      {loading && items.length === 0 ? <Spinner label="Loading your activity..." /> : null}
      {!loading && items.length === 0 && !error ? (
        <EmptyState icon="🔔" title={tab === "unread" ? "You are all caught up" : "No activity yet"}>
          Likes, comments, new followers and hunt news will appear here.
        </EmptyState>
      ) : null}

      {items.length > 0 ? (
        <div className="card notif-list">
          {items.map((n) => (
            <div key={n.id} style={{ position: "relative" }}>
              <button type="button" className={`notif-item${n.read ? "" : " unread"}`} onClick={() => void open(n)}>
                <span className="notif-icon" aria-hidden="true">
                  {iconFor(n.type)}
                </span>
                <span className="notif-body">
                  <strong>{n.title}</strong>
                  <p className="muted small">{n.body}</p>
                  <span className="muted small">{timeAgo(n.createdAt)}</span>
                </span>
                {!n.read ? <span className="notif-dot" aria-label="Unread" /> : null}
              </button>
              <button
                type="button"
                className="icon-btn"
                style={{ position: "absolute", right: 8, top: 8, width: 30, height: 30 }}
                onClick={() => void remove(n.id)}
                aria-label="Remove this notification"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      ) : null}

      <LoadMore hasMore={next !== null} loading={loading} onClick={() => void load(next ?? undefined)} />
    </>
  );
}

// File: web/src/pages/notifications.page.tsx
// End of file