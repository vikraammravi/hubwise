import "server-only";

/**
 * Resend's domain API, for the domains Hubwise itself sends from. Needs a full-access key:
 * RESEND_ADMIN_API_KEY (kept on the console only), else RESEND_API_KEY when that key has full access.
 * Fixed host, timeouts, no redirects; the key is never logged or returned.
 */
const API = "https://api.resend.com/domains";
export type DomainRecord = { record: string; name: string; type: string; value: string; ttl: string | null; priority: number | null; status: string };
export type SendingDomain = { id: string; name: string; status: string; records: DomainRecord[] };
export type DomainFailure = "not_configured" | "key_rejected" | "rejected" | "not_found" | "limit_reached" | "service_error";
export class DomainError extends Error {
  constructor(readonly reason: DomainFailure) { super(`Email domain request failed: ${reason}`); }
}

const KEY = /^re_[A-Za-z0-9_-]{10,}$/;
export function domainAdminKey(): string | null {
  for (const value of [process.env.RESEND_ADMIN_API_KEY, process.env.RESEND_API_KEY]) {
    const key = value?.trim() ?? "";
    if (KEY.test(key)) return key;
  }
  return null;
}

/** Lower-case host names with at least one dot; no IPs, ports, paths or wildcards. */
export function validDomainName(value: string) {
  return value.length <= 253 && /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(value);
}
const DOMAIN_ID = /^[A-Za-z0-9_-]{1,100}$/;

const text = (value: unknown, max = 2000) => typeof value === "string" ? value.slice(0, max) : "";
function parseDomain(value: unknown): SendingDomain {
  const raw = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const id = text(raw.id, 100), name = text(raw.name, 253);
  if (!DOMAIN_ID.test(id) || !validDomainName(name)) throw new DomainError("service_error");
  const records = Array.isArray(raw.records) ? raw.records.flatMap(entry => {
    const row = entry && typeof entry === "object" ? entry as Record<string, unknown> : {};
    if (!text(row.type) || !text(row.name) || !text(row.value)) return [];
    return [{ record: text(row.record, 40), name: text(row.name, 253), type: text(row.type, 10), value: text(row.value), ttl: text(row.ttl, 20) || null,
      priority: typeof row.priority === "number" ? row.priority : null, status: text(row.status, 40) || "not_started" }];
  }) : [];
  return { id, name, status: text(raw.status, 40) || "not_started", records };
}

async function call(path: string, init: { method?: string; body?: unknown } = {}): Promise<unknown> {
  const key = domainAdminKey();
  if (!key) throw new DomainError("not_configured");
  let response: Response;
  try {
    response = await fetch(`${API}${path}`, {
      method: init.method ?? "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${key}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    });
  } catch { throw new DomainError("service_error"); }
  if (response.status === 401 || response.status === 403) {
    const body = await response.json().catch(() => ({})) as { name?: unknown };
    throw new DomainError(body.name === "validation_error" ? "rejected" : "key_rejected");
  }
  if (response.status === 404) throw new DomainError("not_found");
  if (response.status === 429) throw new DomainError("limit_reached");
  if (response.status >= 500) throw new DomainError("service_error");
  if (!response.ok) throw new DomainError("rejected");
  return response.json().catch(() => ({}));
}

/**
 * Registers the domain, or returns it when the account already has it (created: false), for example when
 * another environment shares the account. Reads the first page of the account's domains.
 */
export async function addSendingDomain(name: string): Promise<{ domain: SendingDomain; created: boolean }> {
  if (!validDomainName(name)) throw new DomainError("rejected");
  const list = await call("") as { data?: unknown };
  const existing = Array.isArray(list.data) ? list.data.find(entry => entry && typeof entry === "object" && (entry as { name?: unknown }).name === name) as { id?: unknown } | undefined : undefined;
  if (existing && typeof existing.id === "string") return { domain: await getSendingDomain(existing.id), created: false };
  return { domain: parseDomain(await call("", { method: "POST", body: { name } })), created: true };
}

export async function getSendingDomain(id: string): Promise<SendingDomain> {
  if (!DOMAIN_ID.test(id)) throw new DomainError("not_found");
  return parseDomain(await call(`/${encodeURIComponent(id)}`));
}

/** Asks the provider to check the DNS records now, then returns the domain as it stands. */
export async function verifySendingDomain(id: string): Promise<SendingDomain> {
  if (!DOMAIN_ID.test(id)) throw new DomainError("not_found");
  await call(`/${encodeURIComponent(id)}/verify`, { method: "POST" });
  return getSendingDomain(id);
}

/** Removes the domain from the provider; one it no longer has counts as removed. */
export async function removeSendingDomain(id: string): Promise<void> {
  if (!DOMAIN_ID.test(id)) return;
  try { await call(`/${encodeURIComponent(id)}`, { method: "DELETE" }); }
  catch (error) { if (!(error instanceof DomainError && error.reason === "not_found")) throw error; }
}
