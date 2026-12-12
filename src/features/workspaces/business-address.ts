// Top-level routes in src/app take precedence over customer workspace addresses.
// Keep this list in sync with the reserved-address database migration.
const reservedAddresses = new Set([
  "accept-invite", "activate-account", "admin", "api", "auth", "b", "branch",
  "employee", "forgot-password", "hubwise", "login", "set-password", "superadmin", "workspaces",
]);

// Ahaa keeps its existing registry slug and uses the brand spelling in public links.
const ahaaSlug = "ahaa";
const ahaaAddress = "aaha";

/** Names no new business may take: the app's own routes, and Ahaa's slug and address even after Ahaa is deleted. */
export function businessAddressIsReserved(slug: string): boolean {
  return reservedAddresses.has(slug) || slug === ahaaAddress || slug === ahaaSlug;
}

export function hasBusinessSlugFormat(slug: string): boolean {
  return slug.length >= 2 && slug.length <= 60 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug);
}

export function businessSlugFromAddress(address: string): string | null {
  if (address === ahaaAddress) return ahaaSlug;
  return hasBusinessSlugFormat(address) && !reservedAddresses.has(address) ? address : null;
}

export function businessEntryPath(slug: string): string | null {
  if (!hasBusinessSlugFormat(slug)) return null;
  if (slug === ahaaSlug) return `/${ahaaAddress}`;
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
