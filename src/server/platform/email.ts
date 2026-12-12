import "server-only";
import { hasSameOrigin } from "@/lib/request-origin";
import { emailQuota, parseBusinessEmailDetail, parseEmailSummary, validBusinessId, type BusinessEmail, type EmailStatus, type SendingDomainState } from "@/features/platform/email-model";
import { addSendingDomain, DomainError, domainAdminKey, getSendingDomain, removeSendingDomain, validDomainName, verifySendingDomain, type SendingDomain } from "@/server/infrastructure/email/resend-domains";
import { chosenSender, DOMAIN_SENDER, domainSender } from "@/server/notifications/sender";
import { createSupabaseAdmin } from "@/lib/supabase/admin";
import { emailConfig, emailProviderName, validEmailAddress } from "@/server/infrastructure/email/email";
import { emailDailyCap } from "@/server/notifications/deliver";
import { PlatformAccessError, platformSession } from "./access";

const headers = { "Cache-Control": "private, no-store" };
/** A whole-number setting (the provider plan's limits); the default when unset or invalid. */
function envCount(name: string, fallback: number) {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}
type Session = Awaited<ReturnType<typeof platformSession>>;
/** Whose domain: a business, or Hubwise itself (null). */
type Owner = string | null;

type StoredSender = { business_id: string | null; domain: string; provider_domain_id: string; domain_status: string; sender_address: string | null; checked_at: string | null; created_here: boolean };
const FIELDS = "business_id,domain,provider_domain_id,domain_status,sender_address,checked_at,created_here";
async function storedSenders(session: Session): Promise<StoredSender[] | null> {
  const { data, error } = await session.from("email_senders").select(FIELDS);
  return error ? null : (data ?? []) as StoredSender[];
}
async function storedSender(session: Session, owner: Owner): Promise<StoredSender | null> {
  const query = session.from("email_senders").select(FIELDS);
  const { data, error } = await (owner ? query.eq("business_id", owner) : query.is("business_id", null)).maybeSingle();
  if (error) throw new PlatformAccessError("Unable to read the sending domain. Apply the email senders migration first.", 503);
  return data as StoredSender | null;
}
const stateOf = (stored: StoredSender, live: SendingDomain | null): SendingDomainState =>
  ({ name: stored.domain, status: live?.status ?? stored.domain_status, records: live?.records ?? null, sender: stored.sender_address ?? domainSender(stored.domain), checkedAt: stored.checked_at, createdHere: stored.created_here !== false });

/** The owner's domain with live records and status; a status change seen here is saved, since emails follow the stored status. */
async function liveDomain(session: Session, owner: Owner, stored?: StoredSender | null): Promise<SendingDomainState | null> {
  const row = stored === undefined ? await storedSender(session, owner) : stored;
  if (!row) return null;
  const live = domainAdminKey() ? await getSendingDomain(row.provider_domain_id).catch(() => null) : null;
  if (live && live.name === row.domain && live.status !== row.domain_status) await save(session, owner, live, null, true).catch(() => undefined);
  return stateOf(row, live);
}

/** Email setup and counts for the console. Never includes the key; sender addresses are not secret. */
export async function emailStatus(session: Session, platformDomain?: SendingDomainState | null | "stored"): Promise<EmailStatus> {
  const [summary, stored, chosen, settings] = await Promise.all([session.rpc("platform_email_summary"), storedSenders(session), chosenSender(createSupabaseAdmin()).catch(() => null),
    session.from("platform_email_settings").select("reply_to_address").eq("id", true).maybeSingle()]);
  const config = emailConfig(chosen);
  const parsed = summary.error ? null : parseEmailSummary(summary.data);
  const platformRow = stored?.find(row => row.business_id === null) ?? null;
  // Business domains show their stored status here; live records are read when one is opened (Resend allows few requests a second).
  const businesses = new Map<string, BusinessEmail>();
  for (const row of parsed?.businesses ?? []) businesses.set(row.businessId, { ...row, domain: null });
  for (const row of stored ?? []) if (row.business_id) {
    const entry = businesses.get(row.business_id) ?? { businessId: row.business_id, sentToday: 0, sent30d: 0, notDelivered30d: 0, lastSentAt: null, domain: null };
    businesses.set(row.business_id, { ...entry, domain: stateOf(row, null) });
  }
  return {
    configured: !!config, provider: emailProviderName(), sender: config?.from ?? null, senderSource: config ? (chosen ? "console" : "setting") : null,
    domainManagement: domainAdminKey() !== null, domain: platformDomain === "stored" ? (platformRow ? stateOf(platformRow, null) : null) : platformDomain !== undefined ? platformDomain : await liveDomain(session, null, platformRow), dailyCap: emailDailyCap(),
    sentToday: parsed?.sentToday ?? null, week: parsed?.week ?? null, businesses: parsed || stored ? [...businesses.values()] : null,
    platform: parsed?.platform ?? null, days: parsed?.days ?? null,
    replyTo: settings.error ? null : (settings.data as { reply_to_address: string | null } | null)?.reply_to_address ?? null,
    quota: parsed ? emailQuota({ monthLimit: envCount("EMAIL_MONTHLY_QUOTA", 3000), dayLimit: envCount("EMAIL_PROVIDER_DAILY_QUOTA", 100), resetDay: envCount("EMAIL_QUOTA_RESET_DAY", 1),
      now: new Date(), days: parsed.days, sentTodayUtc: parsed.sentTodayUtc, provider: parsed.providerQuota }) : null,
  };
}

const DOMAIN_MESSAGES: Record<string, string> = {
  not_configured: "Domain management requires an email provider key with full access on this environment.",
  key_rejected: "The email provider refused the key. Domains need a key with full access.",
  rejected: "The email provider did not accept that domain. Check the spelling, and that the provider plan allows another domain.",
  not_found: "The email provider no longer has this domain. Remove it and add it again.",
  limit_reached: "The email provider is limiting requests. Try again in a minute.",
  service_error: "The email provider could not be reached. Try again.",
};
function domainFailure(error: unknown): Response {
  if (error instanceof PlatformAccessError) return Response.json({ error: error.message }, { status: error.status, headers });
  if (error instanceof DomainError) return Response.json({ error: DOMAIN_MESSAGES[error.reason] }, { status: error.reason === "not_configured" || error.reason === "rejected" ? 400 : 502, headers });
  return Response.json({ error: "Unable to update the sending domain." }, { status: 503, headers });
}
async function readJson(request: Request): Promise<Record<string, unknown>> {
  if (!hasSameOrigin(request)) throw new PlatformAccessError("Request not allowed.", 403);
  const raw = await request.text();
  if (raw.length > 1024) throw new PlatformAccessError("Request too large.", 413);
  try { const body: unknown = raw ? JSON.parse(raw) : {}; if (body && typeof body === "object" && !Array.isArray(body)) return body as Record<string, unknown>; } catch { /* below */ }
  throw new PlatformAccessError("Invalid request.", 400);
}
/** The owner named by a request: a business that exists, or Hubwise when none is given. */
async function ownerOf(session: Session, value: unknown): Promise<Owner> {
  if (value === undefined || value === null || value === "") return null;
  if (!validBusinessId(value)) throw new PlatformAccessError("Invalid business.", 400);
  const { data, error } = await session.from("businesses").select("id").eq("id", value).maybeSingle();
  if (error) throw new PlatformAccessError("Unable to check the business.", 503);
  if (!data) throw new PlatformAccessError("Business not found.", 404);
  return value;
}
async function actor(session: Session) {
  const { data: { user } } = await session.auth.getUser();
  if (!user) throw new PlatformAccessError("Sign in to continue.", 401);
  return user.id;
}
/**
 * Stores the domain through the server-only database function: the status saved is the one just read from
 * the provider, never one a browser supplied, and the change is recorded against the signed-in administrator.
 */
async function save(session: Session, owner: Owner, domain: SendingDomain, sender: string | null, keepSender: boolean, added?: { created: boolean }) {
  const result = await createSupabaseAdmin().rpc("platform_save_email_sender", { p_actor: await actor(session), p_business_id: owner, p_domain: domain.name,
    p_provider_domain_id: domain.id, p_domain_status: domain.status, p_sender_address: sender, p_keep_sender: keepSender,
    p_allow_insert: !!added, p_created_here: added?.created ?? true });
  if (result.error) {
    if (result.error.code === "42501") throw new PlatformAccessError("Platform access is required.", 403);
    if (result.error.code === "22023") throw new PlatformAccessError("Choose a sender only after the domain is verified.", 409);
    if (result.error.code === "55000") throw new PlatformAccessError("Remove the current domain before adding another.", 409);
    if (result.error.code === "23505") throw new PlatformAccessError(/business_id|email_senders_platform/.test(result.error.message ?? "") ? "A domain was just added here. Refresh to see it." : "That domain is already used by Hubwise or another business.", 409);
    throw new PlatformAccessError("Unable to save the sending domain. Apply the email senders migration first.", 503);
  }
  // Only adding creates a row; a change that finds none means the domain was removed meanwhile.
  if (!added && result.data === null) throw new PlatformAccessError("This domain was removed. Refresh to continue.", 409);
}
/** The response to a change: the owner's domain as the provider just returned it (no second request), and the email status. */
async function reply(session: Session, owner: Owner, live: SendingDomain | null) {
  const stored = await storedSender(session, owner);
  const domain = stored ? stateOf(stored, live && live.name === stored.domain ? live : null) : null;
  // A business change does not ask the provider about the Hubwise domain again (the provider allows few requests a second).
  return Response.json({ email: await emailStatus(session, owner === null ? domain : "stored"), domain }, { headers });
}

/** GET ?business=<id>: one business's emails per day, recent delivery issues and its domain with live DNS records. */
export async function getBusinessEmail(request: Request) {
  try {
    const session = await platformSession();
    const owner = await ownerOf(session, new URL(request.url).searchParams.get("business"));
    if (!owner) throw new PlatformAccessError("Choose a business.", 400);
    const [summary, domain] = await Promise.all([session.rpc("platform_email_business_summary", { p_business_id: owner }), liveDomain(session, owner)]);
    const detail = summary.error ? null : parseBusinessEmailDetail({ ...(summary.data as object), domain });
    if (!detail) throw new PlatformAccessError("Unable to load this business's email. Apply the email senders migration first.", 503);
    return Response.json({ detail }, { headers });
  } catch (error) { return domainFailure(error); }
}

/** POST { domain, businessId? }: registers the domain with the provider and returns its DNS records. */
export async function addEmailDomain(request: Request) {
  try {
    const body = await readJson(request);
    const session = await platformSession();
    const owner = await ownerOf(session, body.businessId);
    const name = typeof body.domain === "string" ? body.domain.trim().toLowerCase().replace(/\.$/, "") : "";
    if (!validDomainName(name)) throw new PlatformAccessError("Enter a domain like example.com.", 400);
    // Checked before the provider is asked, so a refused domain is never left in the provider account.
    const current = await storedSender(session, owner);
    if (current && current.domain !== name) throw new PlatformAccessError("Remove the current domain before adding another.", 409);
    const taken = await session.from("email_senders").select("business_id").eq("domain", name).maybeSingle();
    if (taken.data && (taken.data as { business_id: string | null }).business_id !== owner) throw new PlatformAccessError("That domain is already used by Hubwise or another business.", 409);
    const { domain, created } = await addSendingDomain(name);
    try { await save(session, owner, domain, null, true, { created }); }
    catch (error) {
      // Not left in the provider account when it cannot be recorded (e.g. another tab added a domain first).
      if (created) await removeSendingDomain(domain.id).catch(() => undefined);
      throw error;
    }
    return reply(session, owner, domain);
  } catch (error) { return domainFailure(error); }
}

/** DELETE { businessId? }: removes the domain from the provider and the console; emails fall back to the next sender. */
export async function removeEmailDomain(request: Request) {
  try {
    const body = await readJson(request);
    const session = await platformSession();
    const owner = await ownerOf(session, body.businessId);
    const current = await storedSender(session, owner);
    if (!current) throw new PlatformAccessError("There is no domain to remove.", 409);
    const actorId = await actor(session);
    // Emails stop using the domain first; then the provider's copy goes. If that fails, only an unused
    // domain is left in the provider account, never a stored sender pointing at a domain that is gone.
    const result = await createSupabaseAdmin().rpc("platform_remove_email_sender", { p_actor: actorId, p_business_id: owner });
    if (result.error) throw new PlatformAccessError(result.error.code === "42501" ? "Platform access is required." : "Unable to remove the sending domain.", result.error.code === "42501" ? 403 : 503);
    // A domain that was already in the provider account is only unlinked: another environment may use it.
    if (current.created_here) await removeSendingDomain(current.provider_domain_id).catch(() => console.error("Sending domain left in the provider account"));
    return reply(session, owner, null);
  } catch (error) { return domainFailure(error); }
}

/**
 * Deleting a business removes its sending domain row with it (on delete cascade), so the provider's copy is
 * found first: the id of a domain this console created, or null. Call releaseSendingDomain after the delete.
 */
export async function sendingDomainOf(session: Session, businessId: string): Promise<string | null> {
  const { data, error } = await session.from("email_senders").select("provider_domain_id,created_here").eq("business_id", businessId).maybeSingle();
  const row = !error && data ? data as { provider_domain_id?: unknown; created_here?: unknown } : null;
  return row?.created_here === true && typeof row.provider_domain_id === "string" ? row.provider_domain_id : null;
}
/** Deletes a deleted business's domain from the provider; a failure leaves only an unused domain there. */
export async function releaseSendingDomain(providerDomainId: string | null) {
  if (!providerDomainId || !domainAdminKey()) return;
  try { await removeSendingDomain(providerDomainId); } catch { /* the business is already gone */ }
}

/**
 * POST { businessId?, local }: the address emails come from at the owner's verified domain, such as its
 * mailbox (local "orders" for orders@<domain>); null goes back to notifications@<domain>. The status saved
 * with it is read from the provider now, so an address is only chosen on a domain that is verified.
 */
export async function setEmailSender(request: Request) {
  try {
    const body = await readJson(request);
    const session = await platformSession();
    const owner = await ownerOf(session, body.businessId);
    const stored = await storedSender(session, owner);
    if (!stored) throw new PlatformAccessError("Add a domain first.", 409);
    const local = body.local === null || body.local === "" ? null : typeof body.local === "string" ? body.local.trim().toLowerCase() : undefined;
    if (local === undefined || (local !== null && !/^[a-z0-9._+-]{1,64}$/.test(local))) throw new PlatformAccessError("Enter the part before @, using letters, numbers, dots, hyphens or underscores.", 400);
    const address = local === null || local === DOMAIN_SENDER ? null : `${local}@${stored.domain}`;
    if (address && !validEmailAddress(address)) throw new PlatformAccessError("Enter a valid address.", 400);
    const domain = await getSendingDomain(stored.provider_domain_id);
    await save(session, owner, domain, address, false);
    return reply(session, owner, domain);
  } catch (error) { return domainFailure(error); }
}

/** POST { businessId? }: asks the provider to check the DNS records now and stores the result. */
export async function verifyEmailDomain(request: Request) {
  try {
    const body = await readJson(request);
    const session = await platformSession();
    const owner = await ownerOf(session, body.businessId);
    const stored = await storedSender(session, owner);
    if (!stored) throw new PlatformAccessError("Add a domain first.", 409);
    // The chosen sender is kept: it is used only while the stored status allows sending (see chosenSender),
    // so a brief "pending" or a failed check pauses it, and it resumes once the domain is verified again.
    const domain = await verifySendingDomain(stored.provider_domain_id);
    await save(session, owner, domain, null, true);
    return reply(session, owner, domain);
  } catch (error) { return domainFailure(error); }
}

/** POST { replyTo }: where replies go when an email has no reply address of its own. Empty clears it. */
export async function setEmailReplyTo(request: Request) {
  try {
    const body = await readJson(request);
    const session = await platformSession();
    const address = typeof body.replyTo === "string" ? body.replyTo.trim().toLowerCase() : "";
    if (address && (address.length > 254 || !validEmailAddress(address))) throw new PlatformAccessError("Enter an email address like name@example.com.", 400);
    const result = await createSupabaseAdmin().rpc("platform_set_email_reply_to", { p_actor: await actor(session), p_address: address || null });
    if (result.error) throw new PlatformAccessError(result.error.code === "42501" ? "Platform access is required." : result.error.code === "23514" ? "Enter an email address like name@example.com." : "Unable to save the reply address.",
      result.error.code === "42501" ? 403 : result.error.code === "23514" ? 400 : 503);
    return Response.json({ email: await emailStatus(session, "stored") }, { headers });
  } catch (error) { return domainFailure(error); }
}

/** GET: email setup and counts for the console's Email section. */
export async function getEmailStatus() {
  try {
    const session = await platformSession();
    return Response.json({ email: await emailStatus(session) }, { headers });
  } catch (error) {
    const known = error instanceof PlatformAccessError;
    return Response.json({ error: known ? error.message : "Unable to load email status." }, { status: known ? error.status : 503, headers });
  }
}
