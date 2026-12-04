/** AI scan outcomes for the superadmin console: counts, dates and failure reasons only. */
export const SCAN_REASONS = ["not_configured", "key_rejected", "access_blocked", "limit_reached", "service_error", "file_rejected", "interrupted", "unknown"] as const;
export type ScanReason = typeof SCAN_REASONS[number];
export const SCAN_REASON_LABELS: Record<ScanReason, string> = {
  not_configured: "scanner settings are missing or wrong", key_rejected: "LlamaIndex rejected the key", access_blocked: "LlamaIndex blocked access", limit_reached: "LlamaIndex credits or rate limit reached",
  service_error: "LlamaIndex did not respond", file_rejected: "unreadable file", interrupted: "interrupted", unknown: "reason not recorded",
};

/** Matches the number of recent attempts in platform_scan_report. */
const RECENT_LIMIT = 20;

export type ScanOutcome = { at: string; succeeded: boolean; reason: ScanReason | null };
export type BusinessScans = { businessId: string; succeeded: number; failed: number; refunded: number; problemsInRow: number; lastFailureAt: string | null; lastFailureReason: ScanReason | null };
export type ScanReport = { recent: ScanOutcome[]; lastSuccessAt: string | null; businesses: BusinessScans[] };

type Raw = Record<string, unknown>;
const object = (value: unknown): Raw => value && typeof value === "object" && !Array.isArray(value) ? value as Raw : {};
const list = (value: unknown) => Array.isArray(value) ? value.map(object) : [];
const count = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
const date = (value: unknown) => typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : null;
const reason = (value: unknown): ScanReason => SCAN_REASONS.find(known => known === value) ?? "unknown";

/** Parses the database report; null when there is none, so "no report" is never shown as "all fine". */
export function parseScanReport(value: unknown): ScanReport | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Raw;
  return {
    recent: list(raw.recent).flatMap(row => {
      const at = date(row.at);
      return at ? [{ at, succeeded: row.succeeded === true, reason: row.succeeded === true ? null : reason(row.reason) }] : [];
    }).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
    lastSuccessAt: date(raw.last_success_at),
    businesses: list(raw.businesses).flatMap(row => typeof row.business_id === "string" ? [{
      businessId: row.business_id, succeeded: count(row.succeeded), failed: count(row.failed), refunded: count(row.refunded),
      problemsInRow: count(row.problems_in_row), lastFailureAt: date(row.last_failure_at),
      lastFailureReason: date(row.last_failure_at) ? reason(row.last_failure_reason) : null,
    }] : []),
  };
}

export type ScanIssue = { level: "down" | "degraded"; title: string; advice: string; failures: number; atLeast: boolean; since: string; lastFailureAt: string };
const ADVICE: Partial<Record<ScanReason, string>> = {
  not_configured: "Check LLAMA_CLOUD_API_KEY and AI_SCANNING_ENABLED in Vercel, then redeploy.",
  key_rejected: "Check that the LlamaIndex key is still active, then the key in Vercel.",
  access_blocked: "Check the LlamaIndex account and project access.",
  limit_reached: "The LlamaIndex credits may be used up or too many scans ran at once.",
  service_error: "LlamaIndex may be having an outage. Try again later.",
};

/**
 * Whether the scanner itself is in trouble, from the newest attempts across every business. A working
 * scan, or a file the scanner read and rejected, ends the streak; interrupted and unrecorded attempts are
 * skipped. Two refusals (settings, key or access) in a row mean it is down; three scanner problems of any kind,
 * degraded. One unreadable photo never raises an alarm.
 */
export function platformScanIssue(report: ScanReport | null): ScanIssue | null {
  const streak: { at: string; reason: ScanReason }[] = [];
  let ended = false;
  for (const outcome of report?.recent ?? []) {
    if (outcome.succeeded || outcome.reason === "file_rejected") { ended = true; break; }
    if (outcome.reason && outcome.reason in ADVICE) streak.push({ at: outcome.at, reason: outcome.reason });
  }
  const refusals = streak.filter(entry => entry.reason === "not_configured" || entry.reason === "key_rejected" || entry.reason === "access_blocked");
  const down = refusals.length >= 2;
  if (!down && streak.length < 3) return null;
  const cause = (down ? refusals : streak)[0].reason;
  return {
    level: down ? "down" : "degraded",
    title: `${down ? "AI scanning is down" : "AI scanning is having problems"}: ${SCAN_REASON_LABELS[cause]}`,
    advice: ADVICE[cause]!, failures: streak.length,
    // The report holds the newest attempts only, so a long outage may have started earlier.
    atLeast: !ended && (report?.recent.length ?? 0) >= RECENT_LIMIT, since: streak[streak.length - 1].at, lastFailureAt: streak[0].at,
  };
}

/** "3 scans stopped by a scanner problem", or nothing below two. Unreadable photos never count. */
export function businessScanWarning(scans: BusinessScans | undefined): string | null {
  return scans && scans.problemsInRow >= 2 ? `${scans.problemsInRow} scans in a row stopped by a scanner problem` : null;
}
