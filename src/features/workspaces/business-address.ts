// Top-level routes in src/app take precedence over customer workspace addresses.
// Keep this list in sync with the reserved-address database migration.
const reservedAddresses = new Set([
  "accept-invite", "activate-account", "admin", "api", "auth", "b", "branch",
  "employee", "forgot-password", "hubwise", "login", "set-password", "superadmin", "workspaces",
]);

// Aaha's id and public address. Until December 2026 its id was spelled "ahaa": that spelling still opens Aaha
// (old links, and the database until its id is renamed) and no other business may take it.
const aahaSlug = "aaha";
const legacyAahaSlug = "ahaa";

/** The current id for a business id read from a link, cookie or the database: the old "ahaa" becomes "aaha". */
export function canonicalBusinessSlug(slug: string): string {
  return slug === legacyAahaSlug ? aahaSlug : slug;
}

/** Every id the database may hold for this business while Aaha's id is being renamed. */
export function businessSlugSpellings(slug: string): string[] {
  return canonicalBusinessSlug(slug) === aahaSlug ? [aahaSlug, legacyAahaSlug] : [slug];
}

/** Names no new business may take: the app's own routes, and Aaha's id in both spellings even after Aaha is deleted. */
export function businessAddressIsReserved(slug: string): boolean {
  return reservedAddresses.has(slug) || slug === aahaSlug || slug === legacyAahaSlug;
}

export function hasBusinessSlugFormat(slug: string): boolean {
  return slug.length >= 2 && slug.length <= 60 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug);
}

export function businessSlugFromAddress(address: string): string | null {
  if (address === aahaSlug || address === legacyAahaSlug) return aahaSlug;
  return hasBusinessSlugFormat(address) && !reservedAddresses.has(address) ? address : null;
}

export function businessEntryPath(id: string): string | null {
  const slug = canonicalBusinessSlug(id);
  if (!hasBusinessSlugFormat(slug)) return null;
  if (slug === aahaSlug) return `/${aahaSlug}`;
  return businessAddressIsReserved(slug) ? null : `/${slug}`;
}

/** Sign-in help pages every business has under its own address, e.g. /aaha/forgot-password. */
export const businessAuthPages = ["forgot-password", "set-password", "invite"] as const;
export type BusinessAuthPage = typeof businessAuthPages[number];

export function businessAuthPath(slug: string, page: BusinessAuthPage): string | null {
  const entry = businessEntryPath(slug);
  return entry ? `${entry}/${page}` : null;
}

export function parseBusinessAuthPath(pathname: string): { slug: string; page: BusinessAuthPage } | null {
  const match = pathname.match(/^\/([^/]+)\/([a-z-]+)$/);
  const slug = match ? businessSlugFromAddress(match[1]) : null;
  const page = businessAuthPages.find(name => name === match?.[2]);
  return slug && page ? { slug, page } : null;
}

/** Remembers, for an hour, which business a password reset was requested from (address only, not a secret). */
export const RESET_BUSINESS_COOKIE = "hubwise_reset_business";
