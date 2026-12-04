/** AI scan charges per business for the superadmin console: scan counts, the scan price and branch names only. */
export const AI_SCAN_MAX_PRICE_CENTS = 1000;
/** Matches business_ai_scan_price: about what LlamaIndex charges for a two-page scan once free credits are used. */
export const DEFAULT_SCAN_PRICE_CENTS = 3;
/** LlamaIndex cost-effective extraction: 8 credits a page, at most two pages a scan. */
export const SCAN_CREDITS_PER_PAGE = 8;
export const SCAN_MAX_CREDITS = SCAN_CREDITS_PER_PAGE * 2;

/** The LlamaIndex account's credits this billing period. Shared by every environment that uses the same key. */
export type ScannerCredits = { granted: number; remaining: number; resetsAt: string | null; plan: string };
export function parseScannerCredits(value: unknown): ScannerCredits | null {
  const raw = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  const whole = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
  const granted = whole(raw?.granted), remaining = whole(raw?.remaining);
  if (granted === null || remaining === null) return null;
  const resetsAt = typeof raw?.resetsAt === "string" && !Number.isNaN(Date.parse(raw.resetsAt)) ? raw.resetsAt : null;
  return { granted, remaining, resetsAt, plan: typeof raw?.plan === "string" ? raw.plan : "" };
}

export type BillingMonth = { month: string; scans: number; unpriced: number; chargeCents: number };
export type BranchScans = { name: string; hub: boolean; used: number };
export type BusinessBilling = { businessId: string; priceCents: number; months: BillingMonth[]; branches: BranchScans[] };

type Raw = Record<string, unknown>;
const object = (value: unknown): Raw => value && typeof value === "object" && !Array.isArray(value) ? value as Raw : {};
const list = (value: unknown) => Array.isArray(value) ? value.map(object) : [];
const count = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;

export function validScanPrice(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= AI_SCAN_MAX_PRICE_CENTS;
}

/** Parses the database payload; null when there is none, so "could not load" is never shown as "nothing to charge". */
export function parseBilling(value: unknown): BusinessBilling[] | null {
  if (!Array.isArray(value)) return null;
  return list(value).flatMap(row => typeof row.business_id === "string" ? [{
    businessId: row.business_id,
    priceCents: validScanPrice(row.price_cents) ? row.price_cents : DEFAULT_SCAN_PRICE_CENTS,
    months: list(row.months).flatMap(entry => typeof entry.month === "string" && /^\d{4}-\d{2}$/.test(entry.month)
      ? [{ month: entry.month, scans: count(entry.scans), unpriced: count(entry.unpriced), chargeCents: count(entry.charge_cents) }] : [])
      .sort((a, b) => a.month.localeCompare(b.month)),
    branches: list(row.branches).flatMap(entry => typeof entry.name === "string" ? [{ name: entry.name, hub: entry.hub === true, used: count(entry.used) }] : []),
  }] : []);
}

/** The newest month is always the current one. */
export function currentMonth(billing: BusinessBilling | undefined): BillingMonth | undefined {
  return billing?.months[billing.months.length - 1];
}

/** "CA$1.20" from whole or fractional cents. */
export function formatCents(cents: number): string {
  return `CA$${(cents / 100).toFixed(2)}`;
}

/** Cents from what a person typed in dollars ("0.10", "$1"); null when it is not a valid price. */
export function priceFromInput(value: string): number | null {
  const text = value.trim().replace(/^(CA)?\$\s*/i, "");
  if (!/^(\d+(\.\d{1,2})?|\.\d{1,2})$/.test(text)) return null;
  const cents = Math.round(Number(text) * 100);
  return validScanPrice(cents) ? cents : null;
}
