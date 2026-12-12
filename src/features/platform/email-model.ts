/** Hubwise email for the console: whether it is set up, today's sends against the daily cap, and the last 7 days. */
export type EmailKind = "password_reset" | "password_changed" | "invoice_sent" | "test";
export type EmailOutcome = { kind: EmailKind; status: "sent" | "failed" | "skipped_limit" | "not_configured"; reason: string | null; count: number; latest: string };
/** A DNS record the sending domain needs, as the provider lists it. */
export type DomainRecord = { record: string; name: string; type: string; value: string; ttl: string | null; priority: number | null; status: string };
/** A sending domain (managed in the console). `records` is null when the provider could not be reached or was not asked. */
export type SendingDomainState = { name: string; status: string; records: DomainRecord[] | null; sender: string | null; checkedAt: string | null;
  /** False when the domain was already in the provider account: removing it here only unlinks it. */
  createdHere?: boolean };
/** One business's emails: today, the last 30 days (the log's retention) and its own sending domain, if any. */
export type BusinessEmail = { businessId: string; sentToday: number; sent30d: number; notDelivered30d: number; lastSentAt: string | null; domain: SendingDomainState | null };
/** A business with no emails and no domain of its own. */
export const EMPTY_BUSINESS_EMAIL: Omit<BusinessEmail, "businessId"> = { sentToday: 0, sent30d: 0, notDelivered30d: 0, lastSentAt: null, domain: null };
export type EmailStatus = {
  configured: boolean; provider: string; sender: string | null;
  /** Where the sender comes from: chosen in the console, or the EMAIL_FROM setting. */
  senderSource?: "console" | "setting" | null;
  /** Whether the server has a key that may manage domains. */
  domainManagement?: boolean;
  domain?: SendingDomainState | null;
  dailyCap: number; sentToday: number | null; week: EmailOutcome[] | null;
  /** Businesses with emails in the last 30 days or their own domain. */
  businesses?: BusinessEmail[] | null;
  /** Hubwise's own emails (the console's password emails) over the same periods. */
  platform?: BusinessEmailCounts | null;
  /** Sends per Toronto day, oldest first, for the last 30 days. */
  days?: EmailDay[] | null;
  /** Where replies go when an email has no reply address of its own. */
  replyTo?: string | null;
  /** The provider's sending allowance: this period and today. */
  quota?: EmailQuota | null;
};
/**
 * The provider plan's allowance. `monthSource` says whether the month's use is what the provider last
 * reported (whole account, every environment) or this environment's own count.
 */
export type EmailQuota = { monthLimit: number; monthUsed: number; monthSource: "provider" | "this_environment"; resetsAt: string;
  dayLimit: number; dayUsed: number; dayResetsAt: string; observedAt: string | null };
/** One business's email detail in the console: sends per day and recent delivery issues. */
export type BusinessEmailDetail = { days: EmailDay[]; week: EmailOutcome[]; domain: SendingDomainState | null };
export type EmailDay = { day: string; sent: number; notDelivered: number };

export const DOMAIN_STATUS_LABELS: Record<string, string> = {
  verified: "Verified", pending: "Checking DNS", not_started: "Waiting for DNS records", failed: "Failed", temporary_failure: "Temporarily failing",
  partially_verified: "Partly verified", partially_failed: "Partly failed",
};

export const EMAIL_KIND_LABELS: Record<EmailKind, string> = { password_reset: "Password reset", password_changed: "Password changed", invoice_sent: "Invoice to branch", test: "Test email" };
export const EMAIL_REASON_LABELS: Record<string, string> = {
  rejected: "Address or content rejected", key_rejected: "Key rejected", limit_reached: "Provider limit reached",
  service_error: "Email service unavailable", not_configured: "Email not set up", daily_cap: "Daily cap reached",
};

const kinds = new Set(Object.keys(EMAIL_KIND_LABELS));
const statuses = new Set(["sent", "failed", "skipped_limit", "not_configured"]);
const count = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;

/** The summary from platform_email_summary; null when it cannot be read. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const validBusinessId = (value: unknown): value is string => typeof value === "string" && UUID.test(value);
export type BusinessEmailCounts = Omit<BusinessEmail, "domain">;
const parseCounts = (row: Record<string, unknown>, businessId: string): BusinessEmailCounts | null => {
  const sentToday = count(row.sent_today ?? row.sentToday), sent30d = count(row.sent_30d ?? row.sent30d), notDelivered30d = count(row.not_delivered_30d ?? row.notDelivered30d);
  const lastSentAt = row.last_sent_at ?? row.lastSentAt;
  if (sentToday === null || sent30d === null || notDelivered30d === null) return null;
  return { businessId, sentToday, sent30d, notDelivered30d, lastSentAt: typeof lastSentAt === "string" ? lastSentAt : null };
};
function parseDays(value: unknown): EmailDay[] | null {
  if (!Array.isArray(value)) return null;
  return value.flatMap(entry => {
    const row = entry && typeof entry === "object" ? entry as Record<string, unknown> : {};
    const sent = count(row.sent), notDelivered = count(row.not_delivered ?? row.notDelivered);
    return typeof row.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(row.day) && sent !== null && notDelivered !== null ? [{ day: row.day, sent, notDelivered }] : [];
  });
}
const asRecord = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
function parseBusinessCounts(value: unknown): BusinessEmailCounts[] {
  return Array.isArray(value) ? value.flatMap(entry => {
    const row = asRecord(entry) ?? {};
    const businessId = row.business_id ?? row.businessId;
    const counts = validBusinessId(businessId) ? parseCounts(row, businessId) : null;
    return counts ? [counts] : [];
  }) : [];
}
const parseDomain = (value: unknown) => (value && typeof value === "object" && typeof (value as SendingDomainState).name === "string" ? value : null) as SendingDomainState | null;

export type ProviderQuotaReport = { monthUsed: number | null; dayUsed: number | null; observedAt: string };
export function parseEmailSummary(value: unknown): { sentToday: number; week: EmailOutcome[]; businesses: BusinessEmailCounts[]; platform: BusinessEmailCounts | null; days: EmailDay[] | null;
  sentTodayUtc: number | null; providerQuota: ProviderQuotaReport | null } | null {
  const raw = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  const sentToday = count(raw?.sent_today);
  if (sentToday === null || !Array.isArray(raw?.week)) return null;
  const week = raw.week.flatMap(entry => {
    const row = entry && typeof entry === "object" ? entry as Record<string, unknown> : {};
    const total = count(row.count);
    if (typeof row.kind !== "string" || !kinds.has(row.kind) || typeof row.status !== "string" || !statuses.has(row.status) || total === null || typeof row.latest !== "string") return [];
    return [{ kind: row.kind as EmailKind, status: row.status as EmailOutcome["status"], reason: typeof row.reason === "string" ? row.reason : null, count: total, latest: row.latest }];
  });
  const platform = asRecord(raw.platform);
  const quota = asRecord(raw.provider_quota);
  const providerQuota = quota && typeof quota.observed_at === "string" ? { monthUsed: count(quota.month_used), dayUsed: count(quota.day_used), observedAt: quota.observed_at } : null;
  return { sentToday, week, businesses: parseBusinessCounts(raw.businesses), platform: platform ? parseCounts(platform, "platform") : null, days: parseDays(raw.days),
    sentTodayUtc: count(raw.sent_today_utc), providerQuota };
}

export function parseEmailStatus(value: unknown): EmailStatus | null {
  const raw = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  const dailyCap = count(raw?.dailyCap);
  if (!raw || typeof raw.configured !== "boolean" || typeof raw.provider !== "string" || dailyCap === null) return null;
  return {
    configured: raw.configured, provider: raw.provider, sender: typeof raw.sender === "string" ? raw.sender : null, dailyCap,
    senderSource: raw.senderSource === "console" || raw.senderSource === "setting" ? raw.senderSource : null,
    domainManagement: raw.domainManagement === true, domain: parseDomain(raw.domain),
    platform: asRecord(raw.platform) ? parseCounts(asRecord(raw.platform)!, "platform") : null, days: parseDays(raw.days),
    replyTo: typeof raw.replyTo === "string" ? raw.replyTo : null, quota: parseQuota(raw.quota),
    businesses: Array.isArray(raw.businesses) ? parseBusinessCounts(raw.businesses).map(row => ({ ...row, domain: parseDomain((raw.businesses as Record<string, unknown>[]).find(entry => entry?.businessId === row.businessId)?.domain) })) : null,
    sentToday: count(raw.sentToday), week: Array.isArray(raw.week) ? parseEmailSummary({ sent_today: 0, week: raw.week })?.week ?? null : null,
  };
}

/** Failures (anything not sent) in the last 7 days. */
export const emailFailures = (week: EmailOutcome[] | null) => (week ?? []).filter(row => row.status !== "sent");

function parseQuota(value: unknown): EmailQuota | null {
  const raw = asRecord(value);
  if (!raw) return null;
  const monthLimit = count(raw.monthLimit), monthUsed = count(raw.monthUsed), dayLimit = count(raw.dayLimit), dayUsed = count(raw.dayUsed);
  if (monthLimit === null || monthUsed === null || dayLimit === null || dayUsed === null || typeof raw.resetsAt !== "string" || typeof raw.dayResetsAt !== "string") return null;
  return { monthLimit, monthUsed, dayLimit, dayUsed, resetsAt: raw.resetsAt, dayResetsAt: raw.dayResetsAt, monthSource: raw.monthSource === "provider" ? "provider" : "this_environment",
    observedAt: typeof raw.observedAt === "string" ? raw.observedAt : null };
}

/** One business's email detail, as the console API returns it. */
export function parseBusinessEmailDetail(value: unknown): BusinessEmailDetail | null {
  const raw = asRecord(value);
  if (!raw) return null;
  const days = parseDays(raw.days);
  const week = Array.isArray(raw.week) ? parseEmailSummary({ sent_today: 0, week: raw.week })?.week ?? [] : [];
  return days ? { days, week, domain: parseDomain(raw.domain) } : null;
}

/**
 * The provider allowance from the plan limits and what was used: the provider's last report when it falls in
 * the current period, else this environment's own count. Periods start on `resetDay` of the month (UTC);
 * the provider's day starts at midnight UTC.
 */
export function emailQuota(input: { monthLimit: number; dayLimit: number; resetDay: number; now: Date; days: EmailDay[] | null; sentTodayUtc: number | null; provider: ProviderQuotaReport | null }): EmailQuota {
  const { now } = input;
  const day = Math.min(Math.max(Math.trunc(input.resetDay) || 1, 1), 28);
  const thisMonth = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), day);
  const periodStart = now.getTime() >= thisMonth ? thisMonth : Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, day);
  const start = new Date(periodStart);
  const resetsAt = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, day)).toISOString();
  const dayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const dayResetsAt = new Date(dayStart + 86400000).toISOString();
  const observed = input.provider ? Date.parse(input.provider.observedAt) : NaN;
  const providerMonth = input.provider?.monthUsed != null && observed >= periodStart ? input.provider.monthUsed : null;
  const startDay = start.toISOString().slice(0, 10);
  const ownMonth = (input.days ?? []).filter(entry => entry.day >= startDay).reduce((sum, entry) => sum + entry.sent, 0);
  const providerDay = input.provider?.dayUsed != null && observed >= dayStart ? input.provider.dayUsed : null;
  // The provider's figure covers every environment; this environment's own count can be newer than it.
  const fromProvider = providerMonth !== null && providerMonth >= ownMonth;
  return { monthLimit: input.monthLimit, monthUsed: fromProvider ? providerMonth : ownMonth, monthSource: fromProvider ? "provider" : "this_environment", resetsAt,
    dayLimit: input.dayLimit, dayUsed: Math.max(providerDay ?? 0, input.sentTodayUtc ?? 0), dayResetsAt, observedAt: input.provider?.observedAt ?? null };
}
