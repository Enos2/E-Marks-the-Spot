/**
 * PROJECT: E Marks the Spot
 * FILE: server/src/lib/mailer.ts
 * STATUS: NEW FILE
 *
 * PURPOSE:
 *   Sends emails from the server: account verification, password reset, and "help alert" messages to emergency contacts.
 *
 * DETAILED EXPLANATION:
 *   PROVIDERS (EMAIL_PROVIDER in .env):
 *     "console"  (default, for development) - nothing is sent; the email is printed in the server log so you can click the
 *                link yourself. In production the BODY is not logged (it contains secret links), only the recipient and subject.
 *     "resend"   - sends through Resend's HTTPS API (needs RESEND_API_KEY and a verified sender in EMAIL_FROM). No extra package
 *                is required: it uses Node's built-in fetch.
 *   sendEmail() never throws: a failed email must not break sign-up or an emergency alert. Failures are logged.
 *   TEMPLATES (plain text plus a simple HTML version; every inserted value is HTML-escaped):
 *     sendVerificationEmail(to, name, token)   link: {APP_BASE_URL}/verify-email?token=...
 *     sendPasswordResetEmail(to, name, token)  link: {APP_BASE_URL}/reset-password?token=...  (valid 1 hour, set by the caller)
 *     sendHelpAlertEmail(to, requesterName, kind, lat, lng) for emergency contacts who have no app account; contains a map link
 *   The tokens in the links are the RAW tokens; the database stores only their hash.
 *
 * USED BY: auth module (batch 4), help module (batch 3).
 *
 * AI NOTE: Never put passwords or full personal data in emails. Keep links on APP_BASE_URL only.
 */
import { env, isProd, logger } from "../config/config";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

const escapeHtml = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export async function sendEmail(message: EmailMessage): Promise<void> {
  if (env.EMAIL_PROVIDER === "console" || !env.RESEND_API_KEY) {
    logger.info(
      { to: message.to, subject: message.subject, ...(isProd ? {} : { text: message.text }) },
      "[email:console] message was NOT actually sent",
    );
    return;
  }

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: env.EMAIL_FROM,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) logger.error({ status: response.status, subject: message.subject }, "Email provider rejected the message");
  } catch (err) {
    logger.error({ err, subject: message.subject }, "Email sending failed");
  }
}

function linkEmail(to: string, subject: string, name: string, intro: string, buttonText: string, url: string, outro: string): EmailMessage {
  const safeName = escapeHtml(name);
  return {
    to,
    subject,
    text: `Hi ${name},\n\n${intro}\n\n${url}\n\n${outro}\n\nE Marks the Spot`,
    html: `<p>Hi ${safeName},</p><p>${escapeHtml(intro)}</p><p><a href="${escapeHtml(url)}">${escapeHtml(buttonText)}</a></p><p>${escapeHtml(outro)}</p><p>E Marks the Spot</p>`,
  };
}

export async function sendVerificationEmail(to: string, name: string, token: string): Promise<void> {
  const url = `${env.APP_BASE_URL}/verify-email?token=${encodeURIComponent(token)}`;
  await sendEmail(
    linkEmail(
      to,
      "Verify your email for E Marks the Spot",
      name,
      "Please confirm your email address to finish setting up your account.",
      "Verify my email",
      url,
      "If you did not create this account, you can ignore this message.",
    ),
  );
}

export async function sendPasswordResetEmail(to: string, name: string, token: string): Promise<void> {
  const url = `${env.APP_BASE_URL}/reset-password?token=${encodeURIComponent(token)}`;
  await sendEmail(
    linkEmail(
      to,
      "Reset your E Marks the Spot password",
      name,
      "We received a request to reset your password. This link works for one hour.",
      "Choose a new password",
      url,
      "If you did not ask for this, ignore this email; your password has not changed.",
    ),
  );
}

export async function sendHelpAlertEmail(to: string, requesterName: string, kind: string, lat: number, lng: number): Promise<void> {
  const mapUrl = `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
  const intro = `${requesterName} sent a "${kind}" alert from E Marks the Spot and listed you as an emergency contact. Their last known location is on the map link below. If this is an emergency, call 999 or 112 now.`;
  await sendEmail({
    to,
    subject: `${requesterName} may need help`,
    text: `${intro}\n\n${mapUrl}\n\nE Marks the Spot`,
    html: `<p>${escapeHtml(intro)}</p><p><a href="${escapeHtml(mapUrl)}">Open location on map</a></p><p>E Marks the Spot</p>`,
  });
}

// File: server/src/lib/mailer.ts
// End of file