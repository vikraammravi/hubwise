import "server-only";
import { createSupabaseAdmin } from "@/lib/supabase/admin";
import { emailConfig, validEmailAddress } from "@/server/infrastructure/email/email";

type Admin = ReturnType<typeof createSupabaseAdmin>;

/** Resend keeps sending through a brief DNS lookup failure on a verified domain. */
const SENDING_STATUSES = new Set(["verified", "temporary_failure"]);
/** The address used at a verified domain; replies go to the reply-to address instead. */
export const DOMAIN_SENDER = "notifications";
export const domainSender = (domain: string) => `${DOMAIN_SENDER}@${domain}`;

type Row = { domain: unknown; sender_address: unknown; domain_status: unknown } | null;
function usable(row: Row) {
  if (!row || !SENDING_STATUSES.has(String(row.domain_status)) || typeof row.domain !== "string") return null;
  const address = typeof row.sender_address === "string" ? row.sender_address : domainSender(row.domain);
  return validEmailAddress(address) ? address : null;
}

/**
 * The sender for an email: the business's own verified domain when it has one, else the Hubwise domain;
 * null to use EMAIL_FROM.
 */
export async function chosenSender(admin: Admin = createSupabaseAdmin(), businessId: string | null = null): Promise<string | null> {
  const fields = "domain,sender_address,domain_status";
  const [own, platform] = await Promise.all([
    businessId ? admin.from("email_senders").select(fields).eq("business_id", businessId).maybeSingle() : Promise.resolve({ data: null, error: null }),
    admin.from("email_senders").select(fields).is("business_id", null).maybeSingle(),
  ]);
  return (!own.error && usable(own.data as Row)) || (!platform.error && usable(platform.data as Row)) || null;
}

/** Where replies go when the email has no reply address of its own (set in the console), or null. */
export async function platformReplyTo(admin: Admin = createSupabaseAdmin()): Promise<string | null> {
  const { data, error } = await admin.from("platform_email_settings").select("reply_to_address").eq("id", true).maybeSingle();
  const address = !error && data ? (data as { reply_to_address: unknown }).reply_to_address : null;
  return typeof address === "string" && validEmailAddress(address) ? address : null;
}

/** Whether Hubwise can send email now: a key, and a chosen sender or EMAIL_FROM. */
export async function emailReady(admin?: Admin): Promise<boolean> {
  if (emailConfig()) return true;
  try { return emailConfig(await chosenSender(admin)) !== null; } catch { return false; }
}
