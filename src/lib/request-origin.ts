/** Compare the browser origin with the public Host, even behind Next's internal URL. */
export function hasSameOrigin(request: Request): boolean {
  const url = new URL(request.url);
  return request.headers.get("origin") === `${url.protocol}//${request.headers.get("host") || url.host}`;
}

const hostOf = (value: string | undefined) => {
  if (!value?.trim()) return null;
  try { return new URL(value.includes("://") ? value : `https://${value}`).host.toLowerCase(); } catch { return null; }
};
/** Hosts this deployment answers on: its Vercel domains, configured app origins and business domains. */
export function trustedAppHosts(): Set<string> {
  const env = process.env;
  const listed = [env.APP_LINK_HOSTS, env.BUSINESS_DEFAULT_HOSTS].flatMap(list => (list ?? "").split(","));
  return new Set([...listed, env.BUSINESS_APP_ORIGIN, env.OPERATIONS_APP_ORIGIN, env.VERCEL_PROJECT_PRODUCTION_URL, env.VERCEL_BRANCH_URL, env.VERCEL_URL]
    .map(hostOf).filter((host): host is string => !!host));
}

/**
 * The origin to put in links sent by email. Never taken from request headers alone (a script can set
 * Host and Origin): the browser's origin is used only when it is one of this deployment's own hosts
 * (or a local development host outside production); otherwise the production domain, or null.
 */
export function linkOrigin(request: Request): string | null {
  const fallback = hostOf(process.env.VERCEL_PROJECT_PRODUCTION_URL);
  const origin = hasSameOrigin(request) ? request.headers.get("origin") : null;
  if (origin) {
    const url = new URL(origin);
    const local = process.env.NODE_ENV !== "production" && (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname.endsWith(".localhost"));
    if (local || (url.protocol === "https:" && trustedAppHosts().has(url.host.toLowerCase()))) return url.origin;
  }
  return fallback ? `https://${fallback}` : null;
}
