import "server-only";
import { createSupabaseAdmin } from "@/lib/supabase/admin";
import { emailConfig, emailProviderName, sendEmail, type EmailFailure, type EmailMessage } from "@/server/infrastructure/email/email";
import { keyedHash } from "@/server/infrastructure/keyed-hash";
import { chosenSender, DOMAIN_SENDER, platformReplyTo } from "./sender";

export type EmailKind = "password_reset" | "password_changed" | "invoice_sent" | "test";
export type DeliveryResult = { ok: true } | { ok: false; reason: EmailFailure | "daily_cap" };
type Admin = ReturnType<typeof createSupabaseAdmin>;

/** Hubwise stays under the provider's free daily limit (Resend: 100). Override with EMAIL_DAILY_CAP. */
export function emailDailyCap() {
  const value = Number(process.env.EMAIL_DAILY_CAP);
  return Number.isInteger(value) && value > 0 && value <= 10000 ? value : 80;
}
/** Addresses are never stored: only this keyed fingerprint, for per-address counts. */
export const recipientHash = (email: string) => keyedHash("email-recipient", email.trim().toLowerCase());

/** Start of today in Toronto, the same day the console summary counts. */
export function torontoDayStart(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
    .formatToParts(now).filter(part => part.type !== "literal").map(part => [part.type, Number(part.value)]));
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  const offset = asUtc - Math.floor(now.getTime() / 1000) * 1000;
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day) - offset);
}

async function record(admin: Admin, row: { kind: EmailKind; business_id: string | null; recipient_hash: string; provider: string; status: string; reason: string | null }) {
  const { error } = await admin.from("email_log").insert(row);
  if (error) console.error("Email log write failed", error.code ?? "unknown");
}

/**
 * The day's share kept for password emails: they may use at most this much, and other emails can never use it,
 * so a busy invoice day cannot stop password resets. Override with EMAIL_PASSWORD_DAILY_CAP.
 */
export function passwordEmailDailyCap() {
  const value = Number(process.env.EMAIL_PASSWORD_DAILY_CAP);
  return Number.isInteger(value) && value >= 0 && value <= emailDailyCap() ? value : Math.floor(emailDailyCap() / 4);
}
/**
 * Password emails one business (or the console) may use in a day, so requests aimed at one cannot use up
 * everyone's share. Override with EMAIL_PASSWORD_BUSINESS_DAILY_CAP.
 */
export function passwordEmailScopeDailyCap() {
  const value = Number(process.env.EMAIL_PASSWORD_BUSINESS_DAILY_CAP);
  const share = passwordEmailDailyCap();
  return Number.isInteger(value) && value >= 0 ? Math.min(value, share) : Math.min(share, 10);
}

/**
 * Sends one email and records the outcome. Never throws and never reveals the address in logs:
 * callers decide whether a failure matters to the person (it never undoes the action that sent it).
 */
export async function deliverEmail(input: { kind: EmailKind; businessId: string | null; message: EmailMessage }, admin: Admin = createSupabaseAdmin()): Promise<DeliveryResult> {
  const base = { kind: input.kind, business_id: input.businessId, recipient_hash: recipientHash(input.message.to) };
  // A business email never falls back to Hubwise's reply address: replies about a business go to that business.
  const [sender, fallbackReplyTo] = await Promise.all([chosenSender(admin, input.businessId).catch(() => null),
    input.message.replyTo ? Promise.resolve(input.message.replyTo) : input.businessId ? Promise.resolve(null) : platformReplyTo(admin).catch(() => null)]);
  // A chosen address (such as a business's mailbox) receives its own replies; only notifications@ needs a reply-to.
  const ownMailbox = !input.message.replyTo && sender !== null && !sender.startsWith(`${DOMAIN_SENDER}@`);
  const replyTo = ownMailbox ? undefined : fallbackReplyTo ?? undefined;
  const message = { ...input.message, replyTo };
  if (!emailConfig(sender)) {
    await record(admin, { ...base, provider: emailProviderName(), status: "not_configured", reason: "not_configured" });
    return { ok: false, reason: "not_configured" };
  }
  // Counting and reserving happen in one locked database step, so parallel requests cannot pass the cap together.
  const reserved = await admin.rpc("reserve_email", {
    p_kind: input.kind, p_business_id: input.businessId, p_recipient_hash: base.recipient_hash, p_provider: emailProviderName(),
    p_day_start: torontoDayStart().toISOString(), p_daily_cap: emailDailyCap(), p_password_cap: passwordEmailDailyCap(),
    p_scope_password_cap: passwordEmailScopeDailyCap(),
  });
  if (reserved.error) { console.error("Email reservation failed", reserved.error.code ?? "unknown"); return { ok: false, reason: "service_error" }; }
  if (typeof reserved.data !== "string") return { ok: false, reason: "daily_cap" };
  const finish = async (values: Record<string, unknown>) => {
    const { error } = await admin.from("email_log").update(values).eq("id", reserved.data);
    if (error) console.error("Email log write failed", error.code ?? "unknown");
  };
  const result = await sendEmail(message, sender);
  if (result.ok) {
    await finish({ status: "sent", provider: result.provider, provider_id: result.id,
      ...(result.quota ? { provider_month_used: result.quota.monthUsed, provider_day_used: result.quota.dayUsed } : {}) });
    return { ok: true };
  }
  await finish({ status: result.reason === "not_configured" ? "not_configured" : "failed", reason: result.reason, provider: result.provider });
  return { ok: false, reason: result.reason };
}
