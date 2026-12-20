import type { Profile } from "@/lib/supabase/types";
import { activeRole } from "@/lib/auth";
import { businessSlugFromAddress, canonicalBusinessSlug } from "./business-address";

export const BUSINESS_COOKIE = "aaha_business";
/** Names used before December 2026, still read so nobody loses their selection or open tab when the new names arrive. */
export const LEGACY_BUSINESS_COOKIE = "ahaa_business";
export const BUSINESS_HEADER = "x-business-id";
export const BUSINESS_API_HEADER = "x-aaha-expected-business-id";
export const LEGACY_BUSINESS_API_HEADER = "x-ahaa-expected-business-id";
/** The business a tab expects an API call to act on, under the current or the old header name. */
export function expectedBusinessHeader(headers: Headers): string | null {
  return headers.get(BUSINESS_API_HEADER) ?? headers.get(LEGACY_BUSINESS_API_HEADER);
}
export const WORKSPACE_CHANGED_EVENT = "aaha:workspace-changed";
export type Business = { id: string; name: string; slug: string; settings: Record<string, unknown> };
export type Workspace = { business: Business; profile: Profile };
export function businessWorkspacesEnabled() { return process.env.NEXT_PUBLIC_BUSINESS_WORKSPACES_ENABLED === "true"; }
/** Accept only a local business entry path; never treat the slug as authorization. */
export function businessEntrySlug(path: string | null): string | null {
  return path?.startsWith("/") ? businessSlugFromAddress(path.slice(1)) : null;
}
export function validBusinessId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
export function businessSelectionCookies(cookie: string): string[] {
  const parts = cookie.split(";").map(part => part.trim());
  const current = parts.filter(part => part.startsWith(BUSINESS_COOKIE + "="));
  return current.length ? current : parts.filter(part => part.startsWith(LEGACY_BUSINESS_COOKIE + "="));
}
/** Selection is a preference, never proof of membership. The database authorizes it. */
export function selectedBusiness(cookie: string): string | null {
  const matches = businessSelectionCookies(cookie);
  if (!matches.length) return null;
  if (matches.length !== 1) throw new Error("Invalid workspace selection.");
  let value: string;
  try { value = decodeURIComponent(matches[0].slice(matches[0].indexOf("=") + 1)); }
  catch { throw new Error("Invalid workspace selection."); }
  if (!validBusinessId(value)) throw new Error("Invalid workspace selection.");
  return value;
}
export function parseWorkspace(value: unknown, userId: string): Workspace {
  if (!value || typeof value !== "object") throw new Error("Workspace access is unavailable.");
  const { business, profile } = value as Partial<Workspace>;
  if (!business || !validBusinessId(business.id) || typeof business.name !== "string" || typeof business.slug !== "string"
    || !business.settings || typeof business.settings !== "object" || Array.isArray(business.settings)
    || !profile || profile.id !== userId || !activeRole(profile)
    || (profile.role !== "CENTRAL_ADMIN" && (!profile.location_id || !validBusinessId(profile.location_id)))) {
    throw new Error("Workspace access is unavailable.");
  }
  return { business: { ...business, slug: canonicalBusinessSlug(business.slug) }, profile };
}
