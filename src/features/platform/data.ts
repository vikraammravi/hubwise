import type { ActivityEvent } from "./activity";
import type { BusinessUsage } from "./usage-model";
import type { BusinessBilling, ScannerCredits } from "./billing-model";
import type { ScanReport } from "./scan-health";
import type { EmailTemplateContent, EmailTemplateKind } from "./email-templates";
import { parseBusinessEmailDetail, type BusinessEmailDetail, type EmailStatus, type SendingDomainState } from "./email-model";
export type OwnerInvitationState = "issued" | "processing" | "completed" | "revoked";
export type OwnerInvitation = { name: string; email: string; state: OwnerInvitationState; created_at: string; expires_at: string; completed_at: string | null };
import type { InvoiceContact } from "@/features/workspaces/branding-model";
export type { InvoiceContact };
export type BusinessBranding = { display_name: string | null; accent: string | null; logo_url: string | null };
export type PlatformBusiness = { id: string; name: string; slug: string; status: "provisioning" | "active" | "suspended"; isolation_ready: boolean; owner_assigned: boolean; created_at: string; invitation?: OwnerInvitation | null; branding?: BusinessBranding | null; invoice_contact?: InvoiceContact | null;
  /** Lifecycle action the server allows for this business (Cancel setup, suspend or restore). */
  lifecycle?: BusinessLifecycleAction | null;
  /** Whether the server allows deleting it with all its data (a suspended business, never Aaha). */
  deletable?: boolean };
export type PlatformDirectory = { businesses: PlatformBusiness[]; invitationsUnavailable: boolean };
/** "delete" cancels a setup; "purge" deletes a suspended business with all its data. */
export type BusinessLifecycleAction = "delete" | "purge" | "suspend" | "restore";

async function send<T>(url: string, init: RequestInit, fallback: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || fallback);
  return result as T;
}
const json = { "Content-Type": "application/json" };
const businessPath = (businessId: string) => `/api/platform/businesses/${encodeURIComponent(businessId)}`;

export async function fetchBusinesses(signal: AbortSignal): Promise<PlatformDirectory> {
  const result = await send<{ businesses: PlatformBusiness[]; invitationsUnavailable?: boolean }>("/api/platform/businesses", { signal }, "Unable to load businesses.");
  return { businesses: result.businesses, invitationsUnavailable: result.invitationsUnavailable === true };
}
export async function registerBusiness(name: string, slug: string): Promise<void> {
  await send("/api/platform/businesses", { method: "POST", headers: json, body: JSON.stringify({ name, slug }) }, "Unable to create business.");
}
export async function activateBusiness(businessId: string): Promise<void> {
  await send(`${businessPath(businessId)}/activate`, { method: "POST" }, "Unable to activate business.");
}
export async function changeBusinessLifecycle(businessId: string, action: BusinessLifecycleAction, confirmName?: string): Promise<void> {
  await send(businessPath(businessId), action === "delete" ? { method: "DELETE" }
    : action === "purge" ? { method: "DELETE", headers: json, body: JSON.stringify({ confirmName }) }
    : { method: "PATCH", headers: json, body: JSON.stringify({ action }) }, "Unable to change the business.");
}
export async function assignBusinessOwner(businessId: string, email: string): Promise<void> {
  await send(`${businessPath(businessId)}/owner`, { method: "POST", headers: json, body: JSON.stringify({ email }) }, "Unable to assign the business admin.");
}
export async function inviteBusinessOwner(businessId: string, name: string, email: string): Promise<{ invitationUrl: string; expiresAt: string }> {
  return send(`${businessPath(businessId)}/owner/invite`, { method: "POST", headers: json, body: JSON.stringify({ name, email }) }, "Unable to create the invitation.");
}
export async function revokeBusinessInvitation(businessId: string): Promise<void> {
  await send(`${businessPath(businessId)}/owner/invite`, { method: "DELETE" }, "Unable to revoke the invitation.");
}

export async function updateBusinessBranding(businessId: string, values: { displayName: string; accent: string; logoUrl: string }): Promise<void> {
  await send(`${businessPath(businessId)}/branding`, { method: "PATCH", headers: json, body: JSON.stringify(values) }, "Unable to save branding.");
}
export async function updateBusinessInvoiceContact(businessId: string, values: { name: string; address: string; phone: string; email: string }): Promise<void> {
  await send(`${businessPath(businessId)}/invoice-contact`, { method: "PATCH", headers: json, body: JSON.stringify(values) }, "Unable to save invoice details.");
}
export async function uploadBusinessLogo(businessId: string, file: File): Promise<string> {
  const form = new FormData();
  form.append("logo", file);
  const result = await send<{ logoUrl: string }>(`${businessPath(businessId)}/branding/logo`, { method: "POST", body: form }, "Unable to upload the logo.");
  return result.logoUrl;
}

export async function resolveBusinessInvitation(businessId: string): Promise<"completed" | "revoked"> {
  const result = await send<{ outcome: "completed" | "revoked" }>(`${businessPath(businessId)}/owner/invite`, { method: "PATCH" }, "Unable to resolve the invitation.");
  return result.outcome;
}

export type AttentionReason = "interrupted" | "ready" | "expired" | "expiring" | "no-admin";
export type AttentionItem = { business: PlatformBusiness; reason: AttentionReason };
const ATTENTION_ORDER: AttentionReason[] = ["interrupted", "ready", "expired", "expiring", "no-admin"];
/** Businesses in setup that need a platform action, most urgent first. */
export function attentionItems(businesses: PlatformBusiness[], now = Date.now(), statusUnknown = false): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const business of businesses) {
    if (business.status !== "provisioning" || business.isolation_ready) continue;
    if (business.owner_assigned) { items.push({ business, reason: "ready" }); continue; }
    if (statusUnknown) continue;
    const status = invitationStatus(business.invitation, now);
    if (status === "review") items.push({ business, reason: "interrupted" });
    else if (status === "expired") items.push({ business, reason: "expired" });
    else if (status === "pending" && new Date(business.invitation!.expires_at).getTime() - now < 6 * 60 * 60 * 1000) items.push({ business, reason: "expiring" });
    else if (status === "none" || status === "revoked") items.push({ business, reason: "no-admin" });
  }
  return items.sort((a, b) => ATTENTION_ORDER.indexOf(a.reason) - ATTENTION_ORDER.indexOf(b.reason) || a.business.name.localeCompare(b.business.name));
}

export type InvitationStatus = "none" | "pending" | "expired" | "review" | "accepted" | "revoked";
/** Display state for the latest invitation; "review" means a redemption outcome needs an operator. */
export function invitationStatus(invitation: OwnerInvitation | null | undefined, now = Date.now()): InvitationStatus {
  if (!invitation) return "none";
  if (invitation.state === "completed") return "accepted";
  if (invitation.state === "processing") return "review";
  if (invitation.state === "revoked") return "revoked";
  return new Date(invitation.expires_at).getTime() <= now ? "expired" : "pending";
}

export async function fetchBusinessUsage(signal: AbortSignal): Promise<{ usage: BusinessUsage[]; scans?: ScanReport | null; billing?: BusinessBilling[] | null; credits?: ScannerCredits | null; generatedAt: string }> {
  return send(`/api/platform/usage`, { signal }, "Unable to load usage.");
}
export async function updateBusinessAiScan(businessId: string, values: { enabled: boolean; monthlyLimit: number; priceCents?: number }): Promise<void> {
  await send(`${businessPath(businessId)}/ai-scan`, { method: "PATCH", headers: json, body: JSON.stringify(values) }, "Unable to update AI scanning.");
}
export async function fetchBusinessActivity(businessId: string, signal: AbortSignal): Promise<ActivityEvent[]> {
  const result = await send<{ events: ActivityEvent[] }>(`${businessPath(businessId)}/activity`, { signal }, "Unable to load activity.");
  return result.events;
}

/** Email setup, today's sends against the cap and the last 7 days, for the console's Email section. */
export async function fetchEmailStatus(signal: AbortSignal): Promise<EmailStatus> {
  return (await send<{ email: EmailStatus }>("/api/platform/email", { signal }, "Unable to load email status.")).email;
}

/** A change to a sending domain returns the owner's domain (with its DNS records) and the refreshed email status. */
export type DomainChange = { email: EmailStatus; domain: SendingDomainState | null };
/** Whose domain: a business id, or null for Hubwise. */
type DomainOwner = string | null;
const domainPath = "/api/platform/email/domain";
const ownerBody = (owner: DomainOwner, values: Record<string, unknown> = {}) => JSON.stringify(owner ? { ...values, businessId: owner } : values);

/** One business's emails per day, recent delivery issues and its sending domain with live DNS records. */
export async function fetchBusinessEmail(businessId: string, signal?: AbortSignal): Promise<BusinessEmailDetail> {
  const result = await send<{ detail: unknown }>(`/api/platform/email/business?business=${encodeURIComponent(businessId)}`, { signal }, "Unable to load this business's email.");
  const detail = parseBusinessEmailDetail(result.detail);
  if (!detail) throw new Error("Unable to load this business's email.");
  return detail;
}
/** Registers a sending domain; the reply lists the DNS records to add. */
export async function addEmailDomain(owner: DomainOwner, domain: string): Promise<DomainChange> {
  return send<DomainChange>(domainPath, { method: "POST", headers: json, body: ownerBody(owner, { domain }) }, "Unable to add the domain.");
}
/** Removes the domain from the email provider and the console. */
export async function removeEmailDomain(owner: DomainOwner): Promise<DomainChange> {
  return send<DomainChange>(domainPath, { method: "DELETE", headers: json, body: ownerBody(owner) }, "Unable to remove the domain.");
}
/** Asks the email provider to check the domain's DNS records now. */
export async function verifyEmailDomain(owner: DomainOwner): Promise<DomainChange> {
  return send<DomainChange>(`${domainPath}/verify`, { method: "POST", headers: json, body: ownerBody(owner) }, "Unable to check the domain.");
}
/** The address before @ that emails come from at a verified domain (such as its mailbox); null for notifications@. */
export async function setEmailSender(owner: DomainOwner, local: string | null): Promise<DomainChange> {
  return send<DomainChange>(`${domainPath}/sender`, { method: "POST", headers: json, body: ownerBody(owner, { local }) }, "Unable to save the from address.");
}
/** One kind of email for the chosen scope: its own saved words, and the default it falls back to (for a business). */
export type EmailTemplateEntry = { kind: EmailTemplateKind; own: EmailTemplateContent | null; shared: EmailTemplateContent | null; updatedAt: string | null };
const templatesPath = "/api/platform/email/templates";
/** The templates of a business (null: the defaults for every business). */
export async function fetchEmailTemplates(businessId: string | null, signal?: AbortSignal): Promise<EmailTemplateEntry[]> {
  return (await send<{ templates: EmailTemplateEntry[] }>(`${templatesPath}${businessId ? `?business=${encodeURIComponent(businessId)}` : ""}`, { signal }, "Unable to load the email templates.")).templates;
}
export async function saveEmailTemplate(businessId: string | null, kind: EmailTemplateKind, content: EmailTemplateContent): Promise<EmailTemplateEntry[]> {
  return (await send<{ templates: EmailTemplateEntry[] }>(templatesPath, { method: "POST", headers: json, body: JSON.stringify({ ...(businessId ? { businessId } : {}), kind, ...content }) }, "Unable to save the template.")).templates;
}
export async function resetEmailTemplate(businessId: string | null, kind: EmailTemplateKind): Promise<EmailTemplateEntry[]> {
  return (await send<{ templates: EmailTemplateEntry[] }>(templatesPath, { method: "DELETE", headers: json, body: JSON.stringify({ ...(businessId ? { businessId } : {}), kind }) }, "Unable to reset the template.")).templates;
}
/** Where replies go when an email has no reply address of its own; empty clears it. */
export async function setEmailReplyTo(replyTo: string): Promise<EmailStatus> {
  return (await send<{ email: EmailStatus }>("/api/platform/email/settings", { method: "POST", headers: json, body: JSON.stringify({ replyTo }) }, "Unable to save the reply address.")).email;
}
