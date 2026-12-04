import { expect, it } from "vitest";
import { businessScanWarning, parseScanReport, platformScanIssue, type ScanReason } from "./scan-health";

const now = Date.parse("2026-12-01T12:00:00Z");
/** Newest first, one hour apart; "ok" is a working scan. */
const report = (...outcomes: (ScanReason | "ok")[]) => parseScanReport({
  recent: outcomes.map((outcome, index) => ({ at: new Date(now - index * 3600000).toISOString(), succeeded: outcome === "ok", reason: outcome === "ok" ? null : outcome })),
  last_success_at: "2026-11-30T00:19:00Z", businesses: [],
});

it("calls scanning down after two refusals in a row, whatever interrupted attempts came between", () => {
  expect(platformScanIssue(report("key_rejected", "interrupted", "key_rejected", "ok"))).toMatchObject({ level: "down", title: "AI scanning is down: LlamaIndex rejected the key", failures: 2 });
  expect(platformScanIssue(report("service_error", "access_blocked", "key_rejected", "ok"))).toMatchObject({ level: "down", title: "AI scanning is down: LlamaIndex blocked access", failures: 3 });
});

it("calls it degraded after three other scanner problems", () => {
  expect(platformScanIssue(report("limit_reached", "service_error", "limit_reached", "ok"))).toMatchObject({ level: "degraded", title: "AI scanning is having problems: LlamaIndex credits or rate limit reached" });
});

it.each([
  [["key_rejected", "ok", "key_rejected"]], [["ok", "key_rejected", "key_rejected"]], [["file_rejected", "key_rejected", "key_rejected"]],
  [["file_rejected", "file_rejected", "file_rejected"]], [["service_error", "limit_reached"]], [["unknown", "unknown", "unknown"]], [[]],
] as (ScanReason | "ok")[][][])("raises no alarm for %j", outcomes => {
  expect(platformScanIssue(report(...outcomes))).toBeNull();
});

it("never treats a missing report as all fine, and drops malformed rows", () => {
  expect(parseScanReport(null)).toBeNull();
  expect(parseScanReport([])).toBeNull();
  expect(parseScanReport({ recent: [{ at: "bad" }, "junk"], businesses: [{}, { business_id: "b", failed: -1, problems_in_row: 2, last_failure_at: "2026-12-01T00:00:00Z", last_failure_reason: "made up" }] }))
    .toEqual({ recent: [], lastSuccessAt: null, businesses: [{ businessId: "b", succeeded: 0, failed: 0, refunded: 0, problemsInRow: 2, lastFailureAt: "2026-12-01T00:00:00Z", lastFailureReason: "unknown" }] });
});

it("warns about a business from two failures in a row", () => {
  const scans = (problemsInRow: number) => ({ businessId: "b", succeeded: 0, failed: problemsInRow, refunded: 0, problemsInRow, lastFailureAt: "2026-12-01T00:00:00Z", lastFailureReason: "key_rejected" as const });
  expect(businessScanWarning(undefined)).toBeNull();
  expect(businessScanWarning(scans(1))).toBeNull();
  expect(businessScanWarning(scans(3))).toBe("3 scans in a row stopped by a scanner problem");
});

it("alerts on broken scanner settings and admits when a long outage started earlier than the report", () => {
  expect(platformScanIssue(report("not_configured", "not_configured", "ok"))).toMatchObject({ level: "down", failures: 2, atLeast: false });
  expect(platformScanIssue(report(...Array<ScanReason>(20).fill("key_rejected")))).toMatchObject({ failures: 20, atLeast: true });
});
