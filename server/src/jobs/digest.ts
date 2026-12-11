/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/jobs/digest.ts
 * STATUS: UPDATED FILE - the weekly summary now goes through the email retry queue (lib/outbox.ts) and carries List-Unsubscribe headers (one-click when API_PUBLIC_URL is set).
 *
 * PURPOSE:
 *   The weekly email summary: works out what happened to a member's marks in the last 7 days, writes the email, and queues it for the members who asked for it.
 *
 * DETAILED EXPLANATION:
 *   OPT-IN AND SAFETY: only members with an ENABLED subscription, an ACTIVE account and a VERIFIED email address are considered, at most one email per 6 days each.
 *   CONTENT: counts from creator Insights for the last 7 days (shown, opened, likes, comments, reshares, saves, new followers), the member's most popular mark of the week, and how many
 *   notifications are unread, with links to the website. NO names of other people appear. If there is nothing to report the email is NOT sent (no empty emails).
 *   DELIVERY: the email is saved in the outbox and sent by the email worker within about half a minute; a temporary provider problem is retried for up to a day (see lib/outbox.ts).
 *   UNSUBSCRIBE: every email has a link to /unsubscribe?token=... The token is the member id plus an HMAC signature made with the server's secret key, so nothing has to be stored and nobody
 *   can forge a link for someone else. The link opens a page with a button (so mail scanners that open links do not unsubscribe people by accident). The email also carries the
 *   List-Unsubscribe header that Gmail and others use for their own "Unsubscribe" button: with the optional environment variable API_PUBLIC_URL (the public https address of this API) it is the
 *   one-click form (POST /api/v1/digest/one-click?token=...); without it, a plain link to the website page.
 *   renderDigest(), buildUnsubscribeHeaders(), makeUnsubscribeToken() and verifyUnsubscribeToken() are PURE (unit-tested).
 *
 * CONNECTS TO: modules/insights/insights.ts (buildOverview), lib/outbox.ts, db tables digest_subscriptions (migration 009), users, notifications, jobs/jobs.ts, modules/digest/digest.ts.
 *
 * AI NOTE: Keep it opt-in. Never include other people's names or any exact location in the email. Escape everything that goes into the HTML part. Never log the token.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { env, logger } from "../config/config";
import { query } from "../db/database";
import { processOutbox, queueEmail } from "../lib/outbox";
import { buildOverview } from "../modules/insights/insights";

export interface DigestInput {
  name: string;
  appUrl: string;
  unsubscribeUrl: string;
  totals: { views: number; opens: number; likes: number; comments: number; reshares: number; saves: number; newFollowers: number };
  topMark: { id: string; title: string } | null;
  unread: number;
}

export interface DigestEmail {
  subject: string;
  text: string;
  html: string;
  headers?: Record<string, string>;
}

/* ------------------------------------------------------------------ */
/* Unsubscribe token and headers (pure)                                 */
/* ------------------------------------------------------------------ */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function makeUnsubscribeToken(userId: string, keyHex: string): string {
  const mac = createHmac("sha256", Buffer.from(keyHex, "hex")).update(`digest-unsubscribe:${userId}`).digest("base64url");
  return `${userId}.${mac}`;
}

/** Returns the member id when the token is genuine, otherwise null. */
export function verifyUnsubscribeToken(token: string, keyHex: string): string | null {
  if (token.length < 38 || token[36] !== ".") return null;
  const userId = token.slice(0, 36);
  if (!UUID_RE.test(userId)) return null;
  const given = Buffer.from(token.slice(37));
  const expected = Buffer.from(makeUnsubscribeToken(userId, keyHex).slice(37));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return userId;
}

/** The List-Unsubscribe header (and the one-click companion when the public API address is known). */
export function buildUnsubscribeHeaders(options: { token: string; appUrl: string; apiUrl: string | null }): Record<string, string> {
  if (options.apiUrl) {
    const oneClick = `${options.apiUrl.replace(/\/$/, "")}/api/v1/digest/one-click?token=${options.token}`;
    return { "List-Unsubscribe": `<${oneClick}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
  }
  return { "List-Unsubscribe": `<${options.appUrl.replace(/\/$/, "")}/unsubscribe?token=${options.token}>` };
}

/* ------------------------------------------------------------------ */
/* The email (pure)                                                     */
/* ------------------------------------------------------------------ */

const escapeHtml = (value: string): string => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Returns null when there is nothing to report (unless `force`, used for the "send me a sample" button). */
export function renderDigest(input: DigestInput, options: { force?: boolean } = {}): DigestEmail | null {
  const t = input.totals;
  const reactions = t.likes + t.comments + t.reshares + t.saves;
  const quiet = reactions === 0 && t.newFollowers === 0 && t.views === 0 && input.unread === 0;
  if (quiet && !options.force) return null;

  const lines: string[] = [];
  if (t.views > 0) lines.push(`Your marks were shown ${t.views} time${t.views === 1 ? "" : "s"} and opened ${t.opens} time${t.opens === 1 ? "" : "s"} from feeds.`);
  if (reactions > 0) lines.push(`Other explorers left ${t.likes} like${t.likes === 1 ? "" : "s"}, ${t.comments} comment${t.comments === 1 ? "" : "s"}, ${t.reshares} reshare${t.reshares === 1 ? "" : "s"} and ${t.saves} save${t.saves === 1 ? "" : "s"}.`);
  if (t.newFollowers > 0) lines.push(`You gained ${t.newFollowers} new follower${t.newFollowers === 1 ? "" : "s"}.`);
  if (input.topMark) lines.push(`Your most popular mark: "${input.topMark.title}"`);
  if (input.unread > 0) lines.push(`You have ${input.unread} unread notification${input.unread === 1 ? "" : "s"}.`);
  if (lines.length === 0) lines.push("Nothing new this week, but your weekly summary is working.");

  const base = input.appUrl.replace(/\/$/, "");
  const insightsUrl = `${base}/insights`;
  const topUrl = input.topMark ? `${base}/marks/${input.topMark.id}` : null;

  const text = [
    `Hi ${input.name},`,
    "",
    "Here is your week on E Marks the Spot:",
    ...lines.map((line) => `- ${line}`),
    ...(topUrl ? ["", `Open your most popular mark: ${topUrl}`] : []),
    "",
    `See all the details: ${insightsUrl}`,
    "",
    `You get this email because you turned on the weekly summary. Turn it off any time: ${input.unsubscribeUrl}`,
  ].join("\n");

  const html = [
    `<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;color:#2c1d16">`,
    `<h2 style="margin:0 0 12px">Your week on E Marks the Spot</h2>`,
    `<p>Hi ${escapeHtml(input.name)},</p>`,
    `<ul style="padding-left:20px;line-height:1.6">${lines.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>`,
    topUrl ? `<p><a href="${escapeHtml(topUrl)}">Open your most popular mark</a></p>` : "",
    `<p><a href="${escapeHtml(insightsUrl)}" style="display:inline-block;padding:10px 16px;background:#e9a236;color:#2d1c00;border-radius:8px;text-decoration:none;font-weight:bold">See all the details</a></p>`,
    `<p style="font-size:12px;color:#6e5b4d">You get this email because you turned on the weekly summary. <a href="${escapeHtml(input.unsubscribeUrl)}">Turn it off</a> any time.</p>`,
    `</div>`,
  ].join("");

  return { subject: "Your week on E Marks the Spot", text, html };
}

/* ------------------------------------------------------------------ */
/* Building and queueing                                                */
/* ------------------------------------------------------------------ */

function publicApiUrl(): string | null {
  const value = (process.env["API_PUBLIC_URL"] ?? "").trim();
  return /^https:\/\/[^/\s]+/i.test(value) ? value.replace(/\/$/, "") : null;
}

export async function composeDigest(userId: string, name: string, options: { force?: boolean } = {}): Promise<DigestEmail | null> {
  const overview = await buildOverview(userId, 7);
  const unread = await query<{ n: number }>("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL", [userId]);
  const top = overview.topMarks[0];
  const base = env.APP_BASE_URL.replace(/\/$/, "");
  const token = makeUnsubscribeToken(userId, env.FIELD_ENCRYPTION_KEY);
  const email = renderDigest(
    {
      name,
      appUrl: base,
      unsubscribeUrl: `${base}/unsubscribe?token=${token}`,
      totals: overview.totals,
      topMark: top && top.points > 0 ? { id: top.id, title: top.title } : null,
      unread: unread.rows[0]?.n ?? 0,
    },
    options,
  );
  return email ? { ...email, headers: buildUnsubscribeHeaders({ token, appUrl: base, apiUrl: publicApiUrl() }) } : null;
}

export interface DigestRecipient {
  user_id: string;
  email: string;
  display_name: string;
}

/** Members who should get a digest now. Exported for the tests. */
export async function selectDigestRecipients(limit: number): Promise<DigestRecipient[]> {
  const result = await query<DigestRecipient>(
    `SELECT s.user_id, u.email::text AS email, u.display_name
       FROM digest_subscriptions s JOIN users u ON u.id = s.user_id
      WHERE s.enabled AND u.status = 'active' AND u.email_verified_at IS NOT NULL
        AND (s.last_sent_at IS NULL OR s.last_sent_at < now() - interval '6 days')
      ORDER BY s.last_sent_at NULLS FIRST, s.user_id LIMIT $1`,
    [limit],
  );
  return result.rows;
}

/** The weekly job: queues the email for at most `limit` members. Never throws for one member's failure. */
export async function sendDigests(limit: number): Promise<{ checked: number; queued: number; skipped: number }> {
  const recipients = await selectDigestRecipients(limit);
  let queued = 0;
  let skipped = 0;
  for (const recipient of recipients) {
    try {
      const email = await composeDigest(recipient.user_id, recipient.display_name);
      if (!email) {
        skipped += 1;
        continue;
      }
      await queueEmail({ userId: recipient.user_id, kind: "digest", to: recipient.email, subject: email.subject, text: email.text, html: email.html, ...(email.headers ? { headers: email.headers } : {}) });
      await query("UPDATE digest_subscriptions SET last_sent_at = now() WHERE user_id = $1", [recipient.user_id]);
      queued += 1;
    } catch (err) {
      logger.warn({ err }, "Could not prepare a digest");
      skipped += 1;
    }
  }
  return { checked: recipients.length, queued, skipped };
}

/** "Send me a sample now": works for any member with a verified email, even when there is nothing to report. */
export async function sendTestDigest(userId: string): Promise<"sent" | "unverified"> {
  const found = await query<{ email: string; display_name: string; email_verified_at: Date | null }>(
    "SELECT email::text AS email, display_name, email_verified_at FROM users WHERE id = $1 AND status = 'active'",
    [userId],
  );
  const user = found.rows[0];
  if (!user || !user.email_verified_at) return "unverified";
  const email = await composeDigest(userId, user.display_name, { force: true });
  if (email) {
    await queueEmail({ userId, kind: "digest-sample", to: user.email, subject: email.subject, text: email.text, html: email.html, ...(email.headers ? { headers: email.headers } : {}) });
    void processOutbox(5).catch(() => undefined);
  }
  return "sent";
}

// File: server/src/jobs/digest.ts
// End of file