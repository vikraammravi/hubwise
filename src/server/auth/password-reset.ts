import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { createSupabaseAdmin } from "@/lib/supabase/admin";
import { businessAuthPath, businessEntryPath, businessSlugFromAddress, businessSlugSpellings, canonicalBusinessSlug } from "@/features/workspaces/business-address";
import { businessBranding, invoiceContact } from "@/features/workspaces/branding-model";
import { platformAuthPath, PLATFORM_SIGN_IN } from "@/features/platform/brand";
import { validEmailAddress } from "@/server/infrastructure/email/email";
import { setPassword, signOutEverywhere } from "@/server/infrastructure/identity";
import { keyedHash } from "@/server/infrastructure/keyed-hash";
import { deliverEmail } from "@/server/notifications/deliver";
import { emailReady } from "@/server/notifications/sender";
import { absoluteLogo, emailTemplateFor, HUBWISE_BRAND, passwordChangedEmail, passwordResetEmail, type EmailBrand } from "@/server/notifications/templates";

/** A reset is for one business (by its address, e.g. "aaha") or for the Hubwise console. */
export type ResetScope = { business: string } | "platform";
type Admin = ReturnType<typeof createSupabaseAdmin>;
type Business = { id: string; slug: string; name: string; settings: Record<string, unknown> };

export const RESET_LINK_MINUTES = 60;
const PER_ACCOUNT_PER_HOUR = 3;
const PER_ADDRESS_PER_HOUR = 10;
/** Every request counts here, including ones for addresses that match no account. */
const REQUESTS_PER_ADDRESS_PER_HOUR = 20;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
/** Reset emails can go out only through Hubwise's own email; otherwise the pages use the old path. */
export const passwordResetEmailReady = () => emailReady();

async function scopedBusiness(admin: Admin, scope: ResetScope): Promise<Business | null | "none"> {
  if (scope === "platform") return null;
  const slug = businessSlugFromAddress(scope.business);
  if (!slug) return "none";
  const { data, error } = await admin.from("businesses").select("id,slug,name,settings,status").in("slug", businessSlugSpellings(slug)).maybeSingle();
  if (error || !data || data.status !== "active") return "none";
  return { id: data.id, slug: canonicalBusinessSlug(data.slug), name: data.name, settings: (data.settings ?? {}) as Record<string, unknown> };
}

/** The active account for this email that may use this scope: an active member of the business, or an active platform administrator. */
async function eligibleAccount(admin: Admin, email: string, business: Business | null) {
  // Exact, case-insensitive match: wildcard characters are escaped, and "*" (a wildcard to the API) is refused.
  if (email.includes("*")) return null;
  const pattern = email.replace(/[\\%_]/g, char => `\\${char}`);
  const { data: profiles, error } = await admin.from("profiles").select("id,email,status").ilike("email", pattern).limit(2);
  if (error || profiles?.length !== 1 || profiles[0].status !== "active" || !profiles[0].email) return null;
  const profile = profiles[0];
  const access = business
    ? await admin.from("business_memberships").select("user_id").eq("business_id", business.id).eq("user_id", profile.id).eq("status", "active").maybeSingle()
    : await admin.from("platform_administrators").select("user_id").eq("user_id", profile.id).eq("is_active", true).maybeSingle();
  return access.error || !access.data ? null : { id: profile.id as string, email: profile.email as string };
}

function brandOf(business: Business | null, origin: string | null): { brand: EmailBrand; replyTo: string | null } {
  if (!business) return { brand: HUBWISE_BRAND, replyTo: null };
  const branding = businessBranding(business);
  return { brand: { name: branding.name, accent: branding.accent, logoUrl: absoluteLogo(branding.logoUrl, origin ?? "") }, replyTo: invoiceContact(business.settings).email };
}
const pagePath = (business: Business | null, page: "set-password" | "sign-in") => business
  ? (page === "sign-in" ? businessEntryPath(business.slug) : businessAuthPath(business.slug, page))
  : (page === "sign-in" ? PLATFORM_SIGN_IN : platformAuthPath("set-password"));

/** Reset links and the email log are kept for 30 days, request counts for a day. Run on a sample of requests. */
async function removeExpiredRecords(admin: Admin) {
  const cutoff = new Date(Date.now() - 30 * 86400_000).toISOString();
  await admin.from("password_reset_tokens").delete().lt("created_at", cutoff);
  await admin.from("email_log").delete().lt("created_at", cutoff);
  await admin.from("password_reset_requests").delete().lt("created_at", new Date(Date.now() - 86400_000).toISOString());
}
const CLEANUP_SHARE = 0.05;

/**
 * Sends a reset link when an eligible account exists and limits allow. Says nothing about the
 * outcome: the caller always answers "if an account exists, we've sent a link".
 */
export async function requestReset(input: { email: string; scope: ResetScope; origin: string; clientAddress: string | null }, admin: Admin = createSupabaseAdmin(), sample = Math.random): Promise<void> {
  const email = input.email.trim();
  if (!validEmailAddress(email)) return;
  // Requests without a network address share one count, so they cannot skip the limit.
  const requestHash = keyedHash("reset-ip", input.clientAddress ?? "unknown");
  const counted = await admin.rpc("note_password_reset_request", { p_request_hash: requestHash, p_per_hour: REQUESTS_PER_ADDRESS_PER_HOUR });
  if (counted.error || counted.data !== true) return;
  if (sample() < CLEANUP_SHARE) await removeExpiredRecords(admin).catch(() => undefined);
  const business = await scopedBusiness(admin, input.scope);
  if (business === "none") return;
  const account = await eligibleAccount(admin, email, business);
  if (!account) return;
  // Limits, ending older links and the new link happen in one locked database step.
  const token = randomBytes(32).toString("base64url");
  const issued = await admin.rpc("issue_password_reset", {
    p_user_id: account.id, p_business_id: business?.id ?? null, p_token_hash: sha256(token), p_request_hash: requestHash,
    p_expires_at: new Date(Date.now() + RESET_LINK_MINUTES * 60_000).toISOString(), p_per_account: PER_ACCOUNT_PER_HOUR, p_per_address: PER_ADDRESS_PER_HOUR,
  });
  if (issued.error || issued.data !== true) return;
  const path = pagePath(business, "set-password");
  if (!path) return;
  const { brand, replyTo } = brandOf(business, input.origin);
  const template = await emailTemplateFor("password_reset", business?.id ?? null, admin);
  const message = passwordResetEmail(brand, `${input.origin}${path}?flow=reset#token=${token}`, RESET_LINK_MINUTES, template);
  await deliverEmail({ kind: "password_reset", businessId: business?.id ?? null, message: { to: account.email, fromName: brand.name, replyTo, ...message } }, admin);
}

export type CompleteResult = { ok: true; signInPath: string; signedOutElsewhere: boolean } | { ok: false; error: string; status: number; code?: "invalid_link" };
const INVALID: CompleteResult = { ok: false, error: "This reset link is invalid or expired. Request a new one.", status: 400, code: "invalid_link" };

/** Uses a reset link once: checks it belongs to this scope, saves the password and signs the account out everywhere. */
export async function completeReset(input: { token: string; password: string; scope: ResetScope; origin: string | null }, admin: Admin = createSupabaseAdmin()): Promise<CompleteResult> {
  if (input.password.length < 12 || input.password.length > 128) return { ok: false, error: "Password must be 12–128 characters.", status: 400 };
  if (!TOKEN.test(input.token)) return INVALID;
  const business = await scopedBusiness(admin, input.scope);
  if (business === "none") return INVALID;
  const usedAt = new Date().toISOString();
  // One statement: only an unused, unexpired link for this scope is claimed, and only once.
  let claim = admin.from("password_reset_tokens").update({ used_at: usedAt }).eq("token_hash", sha256(input.token)).is("used_at", null).gt("expires_at", usedAt);
  claim = business ? claim.eq("business_id", business.id) : claim.is("business_id", null);
  const { data, error } = await claim.select("id,user_id").maybeSingle();
  if (error || !data) return INVALID;
  const release = () => admin.from("password_reset_tokens").update({ used_at: null }).eq("id", data.id).eq("used_at", usedAt);

  const { data: profile } = await admin.from("profiles").select("email,status").eq("id", data.user_id).maybeSingle();
  const account = profile?.status === "active" && profile.email ? await eligibleAccount(admin, profile.email, business) : null;
  if (!account || account.id !== data.user_id) return INVALID;
  if (!await setPassword(account.id, input.password, admin)) { await release(); return { ok: false, error: "Unable to save the new password. Try again.", status: 503 }; }
  // Tried twice: the person is told when other devices may still be signed in.
  const signedOut = await signOutEverywhere(account.id, admin) || await signOutEverywhere(account.id, admin);
  if (!signedOut) console.error("Password reset: other sessions could not be ended");

  const signInPath = pagePath(business, "sign-in") ?? "/";
  // Without a trusted address the notice goes out without a sign-in button, never with a link from the request.
  const { brand, replyTo } = brandOf(business, input.origin);
  const notice = passwordChangedEmail(brand, input.origin ? `${input.origin}${signInPath}` : null, signedOut, await emailTemplateFor("password_changed", business?.id ?? null, admin));
  await deliverEmail({ kind: "password_changed", businessId: business?.id ?? null, message: { to: account.email, fromName: brand.name, replyTo, ...notice } }, admin);
  return { ok: true, signInPath, signedOutElsewhere: signedOut };
}
