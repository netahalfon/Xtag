import "server-only";
import nodemailer, { type Transporter } from "nodemailer";

let cachedTransporter: Transporter | null = null;

function getTransporter(): Transporter {
  if (cachedTransporter) return cachedTransporter;

  const user = process.env.EMAIL;
  const pass = process.env.EMAIL_PASSWORD;

  if (!user || !pass) {
    throw new Error(
      "Email transport not configured: EMAIL / EMAIL_PASSWORD missing",
    );
  }

  cachedTransporter = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user, pass },
  });

  return cachedTransporter;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function toRtlHtml(text: string): string {
  return `<!DOCTYPE html><html dir="rtl" lang="he"><head><meta charset="utf-8"></head><body style="direction:rtl;text-align:right;"><pre style="font-family:Arial,Helvetica,sans-serif;font-size:14px;white-space:pre-wrap;margin:0;direction:rtl;text-align:right;">${escapeHtml(text)}</pre></body></html>`;
}

/**
 * 23.12 (Tamuz): worker documents and password resets belong to clientops, not to him. The address is made from the office
 * address in the settings, because this repository is public. WORKERS_EMAIL overrides it; anything odd → the office, as before.
 */
export function workersDesk(): string {
  const own = (process.env.WORKERS_EMAIL || "").trim();
  if (own) return own;
  const office = (process.env.ADMIN_EMAIL || process.env.EMAIL || "").trim();
  const domain = office.split("@")[1] || "";
  return domain && !/^(gmail|googlemail|hotmail|outlook|yahoo|walla)\./i.test(domain) ? `clientops@${domain}` : office;
}

export async function sendEmail(
  to: string | string[],
  subject: string,
  text: string,
  replyTo?: string,
): Promise<{ ok: boolean; error?: string }> {
  const recipients = Array.isArray(to) ? to.filter(Boolean) : to;
  if (!recipients || (Array.isArray(recipients) && recipients.length === 0)) {
    return { ok: false, error: "No recipients" };
  }

  try {
    const transporter = getTransporter();
    await transporter.sendMail({
      from: process.env.EMAIL,
      to: Array.isArray(recipients) ? undefined : recipients,
      bcc: Array.isArray(recipients) ? recipients : undefined,
      ...(replyTo ? { replyTo } : {}),
      subject,
      text,
      html: toRtlHtml(text),
    });
    return { ok: true };
  } catch (err: any) {
    const message = err?.message ?? String(err);
    console.error("[mailer] sendEmail failed:", message);
    return { ok: false, error: message };
  }
}
