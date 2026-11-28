import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { platformBusinesses } from "@tests/mocks/platform";
import { parseBusinessUsage } from "../usage-model";
import { UsageView, type UsageReport } from "./UsageView";

const business = { ...platformBusinesses[1], id: "11111111-1111-4111-8111-111111111111", name: "Spice Route", status: "active" as const, created_at: "2026-09-01T00:00:00Z" };
const usage = (scan: Record<string, unknown> = {}) => parseBusinessUsage([{
  business_id: business.id, last_activity_at: "2026-11-24T12:00:00Z",
  ai_scan: { enabled: true, monthly_limit: 10, this_month: 9, months: [{ month: "2026-10", count: 4 }, { month: "2026-11", count: 9 }], ...scan },
  people: { members: 4, active_7d: 3, active_30d: 4 }, branches: 2,
  setup: { admin_signed_in: true, branch_added: true, catalog_added: true, first_order: true, first_invoice: false },
}]);
const report = (overrides: Partial<UsageReport> = {}): UsageReport => ({ data: { usage: usage(), generatedAt: "2026-11-25T12:00:00Z" }, loading: false, error: null, refresh: vi.fn(), ...overrides });

it("shows platform totals, the scan trend and one compact row per business that opens its page", () => {
  const onOpen = vi.fn();
  render(<UsageView businesses={[business]} report={report()} onOpen={onOpen} />);
  expect(screen.getByRole("region", { name: "Usage summary" })).toHaveTextContent("AI scans this month9");
  expect(screen.getByRole("table", { name: "AI scans per month across all businesses" })).toHaveTextContent("Nov 20269");
  const row = within(screen.getByRole("region", { name: "By business" })).getAllByRole("row")[1];
  expect(row).toHaveTextContent("9 / 10");
  expect(row).toHaveTextContent("4/5");
  expect(row).toHaveTextContent("Watch");
  // Detailed cards and scan controls live on the business page, not here.
  expect(screen.queryByRole("button", { name: /Manage AI scanning/ })).not.toBeInTheDocument();
  expect(screen.queryByText("Catering")).not.toBeInTheDocument();
  fireEvent.click(within(row).getByRole("button", { name: "Spice Route" }));
  expect(onOpen).toHaveBeenCalledWith(business);
  expect(document.body.textContent).not.toMatch(/\$/);
});

it("shows scanning that is switched off", () => {
  render(<UsageView businesses={[business]} report={report({ data: { usage: usage({ enabled: false, this_month: 0 }), generatedAt: "2026-11-25T12:00:00Z" } })} onOpen={vi.fn()} />);
  expect(within(screen.getByRole("region", { name: "By business" })).getAllByRole("row")[1]).toHaveTextContent("Off");
});

it("shows an error with retry when usage is unavailable", () => {
  const refresh = vi.fn();
  render(<UsageView businesses={[business]} report={report({ data: null, error: "Usage is not available yet.", refresh })} onOpen={vi.fn()} />);
  expect(screen.getByText("Usage is not available yet.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(refresh).toHaveBeenCalled();
});
