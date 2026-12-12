import "server-only";
import { sendWithResend } from "./resend";

/**
 * Hubwise's one way to send an email. The provider sits behind this function and is chosen by
 * EMAIL_PROVIDER, so moving to another service means one new adapter file and a setting.
 */
export type EmailAttachment = { filename: string; content: Uint8Array; contentType: string };
export type EmailMessage = {
  to: string; subject: string; html: string; text: string;
  /** Shown as the sender's name, e.g. the business's name. The address is always EMAIL_FROM. */
  fromName: string; replyTo?: string | null; attachments?: EmailAttachment[];
};
export type EmailFailure = "not_configured" | "rejected" | "key_rejected" | "limit_reached" | "service_error";
/** What the provider reports as used of its sending quota after a send (Resend: month always, day on the free plan). */
export type ProviderQuota = { monthUsed: number | null; dayUsed: number | null };
export type EmailResult = { ok: true; provider: string; id: string | null; quota?: ProviderQuota } | { ok: false; provider: string; reason: EmailFailure };

const EMAIL_ADDRESS = /^[^\s@<>"',;]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/;
export const validEmailAddress = (value: string) => value.length <= 254 && EMAIL_ADDRESS.test(value);

export type EmailConfig = { provider: "resend"; key: string; from: string };
/**
 * The sending setup, or null when email is not set up. `sender` is the address chosen in the console;
 * EMAIL_FROM is the fallback. Never exposes the key outside the server.
 */
export function emailConfig(sender?: string | null): EmailConfig | null {
  const provider = process.env.EMAIL_PROVIDER?.trim().toLowerCase() || "resend";
  const key = process.env.RESEND_API_KEY?.trim() ?? "";
  const from = sender?.trim() || process.env.EMAIL_FROM?.trim() || "";
  if (provider !== "resend" || !/^re_[A-Za-z0-9_-]{10,}$/.test(key) || !validEmailAddress(from)) return null;
  return { provider, key, from };
}
export const emailProviderName = () => process.env.EMAIL_PROVIDER?.trim().toLowerCase() || "resend";

/** Display names may not carry characters that break the From header. */
export function safeSenderName(name: string) {
  return name.replace(/[\r\n"<>\,;:@]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Hubwise";
}

/** Never throws: a failed email is reported, never allowed to undo the action that sent it. */
export async function sendEmail(message: EmailMessage, sender?: string | null): Promise<EmailResult> {
  const config = emailConfig(sender);
  if (!config) return { ok: false, provider: emailProviderName(), reason: "not_configured" };
  if (!validEmailAddress(message.to)) return { ok: false, provider: config.provider, reason: "rejected" };
  // A reply address this check does not accept is left off rather than stopping the email.
  const replyTo = message.replyTo && validEmailAddress(message.replyTo) ? message.replyTo : null;
  return sendWithResend(config, { ...message, replyTo, fromName: safeSenderName(message.fromName) });
}
