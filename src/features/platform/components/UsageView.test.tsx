import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { platformBusinesses } from "@tests/mocks/platform";
import { parseBusinessUsage } from "../usage-model";
import { parseBilling, parseScannerCredits } from "../billing-model";
import { parseScanReport } from "../scan-health";
import { UsageView, type UsageReport } from "./UsageView";

const business = { ...platformBusinesses[1], id: "11111111-1111-4111-8111-111111111111", name: "Spice Route", status: "active" as const, created_at: "2026-09-01T00:00:00Z" };
const usage = (scan: Record<string, unknown> = {}) => parseBusinessUsage([{
  business_id: business.id, last_activity_at: "2026-11-24T12:00:00Z",
  ai_scan: { enabled: true, monthly_limit: 10, this_month: 9, months: [{ month: "2026-10", count: 4 }, { month: "2026-11", count: 9 }], ...scan },
  people: { members: 4, active_7d: 3, active_30d: 4 }, branches: 2,
  setup: { admin_signed_in: true, branch_added: true, catalog_added: true, first_order: true, first_invoice: false },
}]);
const billing = (overrides: Record<string, unknown> = {}) => parseBilling([{ business_id: business.id, price_cents: 10,
  months: [{ month: "2026-10", scans: 4, unpriced: 0, charge_cents: 40 }, { month: "2026-11", scans: 8, unpriced: 2, charge_cents: 60 }],
  branches: [{ name: "Hub", hub: true, used: 1 }, { name: "North", hub: false, used: 8 }], ...overrides }]);
const report = (overrides: Partial<UsageReport> = {}): UsageReport => ({ data: { usage: usage(), scans: { recent: [], lastSuccessAt: null, businesses: [] }, billing: billing(), generatedAt: "2026-11-25T12:00:00Z" }, loading: false, error: null, refresh: vi.fn(), ...overrides });

it("shows platform totals, the scan trend and one compact row per business that opens its AI scanning here", () => {
  render(<UsageView businesses={[business]} report={report()} canManageScans />);
  expect(screen.getByRole("region", { name: "Usage summary" })).toHaveTextContent("AI scans this month9");
  expect(screen.getByRole("table", { name: "AI scans per month across all businesses" })).toHaveTextContent("Nov 20269");
  const row = within(screen.getByRole("region", { name: "By business" })).getAllByRole("row")[1];
  expect(row).toHaveTextContent("9 / 10");
  expect(row).toHaveTextContent("4/5");
  expect(row).toHaveTextContent("Watch");
  expect(screen.getByRole("region", { name: "Usage summary" })).toHaveTextContent("AI charges this monthCA$0.60Successful scans");
  expect(row).toHaveTextContent("CA$0.60");
  // Scan controls are in the business's view, within Usage (not the business page).
  expect(screen.queryByRole("button", { name: /limit and price/ })).not.toBeInTheDocument();
  expect(screen.queryByText("Catering")).not.toBeInTheDocument();
  fireEvent.click(within(row).getByRole("button", { name: "Spice Route" }));
  expect(screen.getByRole("heading", { name: "Spice Route" })).toBeVisible();
  expect(screen.getByRole("region", { name: "AI scans per month" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Set limit and price for Spice Route" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "All businesses" }));
  expect(screen.getByRole("region", { name: "By business" })).toBeVisible();
});

it("says when charges could not be loaded", () => {
  const data = { usage: usage(), scans: null, generatedAt: "2026-11-25T12:00:00Z" };
  render(<UsageView businesses={[business]} report={report({ data: { ...data, billing: null } })} />);
  expect(screen.getByRole("region", { name: "Usage summary" })).toHaveTextContent("AI charges this month—Could not be loaded");
});

it("shows scanning that is switched off", () => {
  render(<UsageView businesses={[business]} report={report({ data: { usage: usage({ enabled: false, this_month: 0 }), generatedAt: "2026-11-25T12:00:00Z" } })} />);
  expect(within(screen.getByRole("region", { name: "By business" })).getAllByRole("row")[1]).toHaveTextContent("Off");
});

it("shows an error with retry when usage is unavailable", () => {
  const refresh = vi.fn();
  render(<UsageView businesses={[business]} report={report({ data: null, error: "Usage is not available yet.", refresh })} />);
  expect(screen.getByText("Usage is not available yet.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(refresh).toHaveBeenCalled();
});

it("shows an outage banner and failed scans per business", () => {
  const scans = parseScanReport({
    recent: [1, 2, 3].map(hours => ({ at: new Date(Date.parse("2026-11-25T12:00:00Z") - hours * 3600000).toISOString(), succeeded: false, reason: "key_rejected" })),
    last_success_at: "2026-11-24T12:00:00Z",
    businesses: [{ business_id: business.id, succeeded: 8, failed: 3, refunded: 3, problems_in_row: 3, last_failure_at: "2026-11-25T11:00:00Z", last_failure_reason: "key_rejected" }],
  });
  render(<UsageView businesses={[business]} report={report({ data: { usage: usage(), scans, generatedAt: "2026-11-25T12:00:00Z" } })} />);
  const alert = screen.getByRole("alert");
  expect(alert).toHaveTextContent("AI scanning is down: LlamaIndex rejected the key");
  expect(alert).toHaveTextContent("3 failed attempts in a row");
  expect(alert).toHaveTextContent("Last successful scan: yesterday");
  expect(alert).toHaveTextContent("LlamaIndex key is still active");
  expect(within(screen.getByRole("region", { name: "By business" })).getAllByRole("row")[1]).toHaveTextContent("3 failed");
});

it("says so when scan failures could not be loaded instead of looking healthy", () => {
  render(<UsageView businesses={[business]} report={report({ data: { usage: usage(), scans: null, generatedAt: "2026-11-25T12:00:00Z" } })} />);
  expect(screen.getByText(/Scan failures could not be loaded/)).toBeInTheDocument();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("shows the LlamaIndex credits left against what businesses are allowed to scan", () => {
  const credits = parseScannerCredits({ granted: 10000, remaining: 9944, resetsAt: "2027-01-04T16:00:00Z", plan: "free_v2" });
  render(<UsageView businesses={[business]} report={report({ data: { usage: usage(), credits, generatedAt: "2026-11-25T12:00:00Z" } })} />);
  const panel = screen.getByRole("region", { name: "AI scanner credits (LlamaIndex)" });
  expect(panel).toHaveTextContent("Credits left9,944of 10,000 this period");
  expect(panel).toHaveTextContent("Scans left, at least621");
  expect(panel).toHaveTextContent("Credits resetJan 4");
  expect(within(panel).getByRole("meter", { name: "LlamaIndex credits left" })).toHaveAttribute("aria-valuenow", "9944");
  expect(panel).not.toHaveTextContent("more credits than the plan");
});

it("warns when business allowances exceed the monthly credits, and says when credits could not be loaded", () => {
  const credits = parseScannerCredits({ granted: 100, remaining: 100, resetsAt: null, plan: "" });
  const { unmount } = render(<UsageView businesses={[business]} report={report({ data: { usage: usage(), credits, generatedAt: "2026-11-25T12:00:00Z" } })} />);
  expect(screen.getByRole("region", { name: "AI scanner credits (LlamaIndex)" })).toHaveTextContent("more credits than the plan gives each month");
  unmount();
  render(<UsageView businesses={[business]} report={report({ data: { usage: usage(), credits: null, generatedAt: "2026-11-25T12:00:00Z" } })} />);
  expect(screen.getByText(/Credits could not be loaded right now/)).toBeInTheDocument();
});
