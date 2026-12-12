import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { platformBusinesses } from "@tests/mocks/platform";
import { fetchBusinessActivity, updateBusinessAiScan, type PlatformBusiness } from "../data";
import { parseBusinessUsage } from "../usage-model";
import { parseBilling } from "../billing-model";
import { BusinessUsageCard } from "./BusinessUsageCard";
import { BusinessDetail } from "./BusinessDetail";
import { UsageView, type UsageReport } from "./UsageView";
import type { BusinessActions } from "./BusinessCard";

vi.mock("../data", async importOriginal => ({ ...await importOriginal<typeof import("../data")>(), updateBusinessAiScan: vi.fn(), fetchBusinessActivity: vi.fn() }));

const business = { ...platformBusinesses[1], id: "11111111-1111-4111-8111-111111111111", name: "Spice Route", status: "active" as PlatformBusiness["status"], isolation_ready: true, owner_assigned: true, created_at: "2026-09-01T00:00:00Z" };
const now = Date.parse("2026-11-25T12:00:00Z");
const usage = (scan: Record<string, unknown> = {}) => parseBusinessUsage([{
  business_id: business.id, last_activity_at: "2026-11-24T12:00:00Z",
  ai_scan: { enabled: true, monthly_limit: 10, this_month: 9, succeeded: 8, failed: 1, months: [{ month: "2026-10", count: 4 }, { month: "2026-11", count: 9 }], ...scan },
  features: { orders: { recent: 12, total: 40, last_at: "2026-11-24T10:00:00Z" } },
  people: { members: 4, active_7d: 3, active_30d: 4 }, branches: 2,
  setup: { admin_signed_in: true, branch_added: true, catalog_added: true, first_order: true, first_invoice: false },
}]);
const billing = (overrides: Record<string, unknown> = {}) => parseBilling([{ business_id: business.id, price_cents: 10,
  months: [{ month: "2026-10", scans: 4, unpriced: 4, charge_cents: 0 }, { month: "2026-11", scans: 8, unpriced: 0, charge_cents: 80 }],
  branches: [{ name: "Hub", hub: true, used: 0 }, { name: "North", hub: false, used: 9 }, { name: "South", hub: false, used: 0 }], ...overrides }]);
const actions: BusinessActions = { inviteEnabled: true, assignEnabled: true, activationEnabled: true, invitationStatusUnknown: false, businessAppOrigin: null,
  onSetUpAdmin: vi.fn(), onReissue: vi.fn(), onRevoke: vi.fn(), onActivate: vi.fn(), onResolve: vi.fn() };

/** AI scanning is managed within Usage: open the business from its table. */
function openInUsage(report: UsageReport, target = business) {
  const view = render(<UsageView businesses={[target]} report={report} canManageScans />);
  fireEvent.click(within(screen.getByRole("region", { name: "By business" })).getByRole("button", { name: target.name }));
  return { rerender: (next: UsageReport) => { view.rerender(<UsageView businesses={[target]} report={next} canManageScans />); } };
}

beforeEach(() => {
  vi.mocked(updateBusinessAiScan).mockResolvedValue();
  vi.mocked(fetchBusinessActivity).mockResolvedValue([]);
});

it("summarises a business's setup and feature use, leaving AI scanning to its own panel", () => {
  render(<BusinessUsageCard business={business} usage={usage()[0]} now={now} />);
  expect(screen.getByText("4/5")).toBeInTheDocument();
  expect(screen.getByText("Orders").closest("li")).toHaveTextContent("12 · yesterday");
  expect(screen.getByText("Catering").closest("li")).toHaveTextContent("Not used yet");
  expect(screen.queryByRole("meter")).not.toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/\$/);
});

it("lets a superadmin change AI scanning from the business's view in Usage", async () => {
  const refresh = vi.fn();
  openInUsage({ data: { usage: usage({ enabled: false, this_month: 0 }), billing: billing(), generatedAt: "2026-11-25T12:00:00Z" }, loading: false, error: null, refresh });
  expect(screen.getByText("Off")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Set limit and price for Spice Route" }));
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.click(dialog.getByRole("checkbox"));
  fireEvent.change(dialog.getByLabelText("Scans a month"), { target: { value: "abc" } });
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  expect(await dialog.findByText(/whole number/)).toBeInTheDocument();
  expect(updateBusinessAiScan).not.toHaveBeenCalled();
  fireEvent.change(dialog.getByLabelText("Scans a month"), { target: { value: "50" } });
  expect(dialog.getByLabelText("Price per scan (CA$)")).toHaveValue("0.10");
  fireEvent.change(dialog.getByLabelText("Price per scan (CA$)"), { target: { value: "12" } });
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  expect(await dialog.findByText(/price from 0.00 to 10.00/)).toBeInTheDocument();
  expect(updateBusinessAiScan).not.toHaveBeenCalled();
  fireEvent.change(dialog.getByLabelText("Price per scan (CA$)"), { target: { value: "0.25" } });
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(updateBusinessAiScan).toHaveBeenCalledWith(business.id, { enabled: true, monthlyLimit: 50, priceCents: 25 }));
  expect(await screen.findByText("AI scanning updated for Spice Route.")).toBeInTheDocument();
  expect(refresh).toHaveBeenCalledWith(true);
});

it("shows charges, the price and each branch's use in the business's view in Usage", async () => {
  const scans = { recent: [], lastSuccessAt: null, businesses: [{ businessId: business.id, succeeded: 8, failed: 1, refunded: 0, problemsInRow: 1, lastFailureAt: "2026-11-25T11:00:00Z", lastFailureReason: "key_rejected" as const }] };
  const data = { usage: usage(), scans, generatedAt: "2026-11-25T12:00:00Z" };
  const { rerender } = openInUsage({ data: { ...data, billing: billing() }, loading: false, error: null, refresh: vi.fn() });
  const panel = screen.getByRole("region", { name: "AI scans and charges" });
  expect(panel).toHaveTextContent("Charge this monthCA$0.808 successful scans");
  expect(panel).toHaveTextContent("Price per scanCA$0.10");
  expect(within(panel).getByRole("table", { name: "AI scans by branch for Spice Route" })).toHaveTextContent("North9");
  expect(within(panel).getByRole("table", { name: "AI scan charges by month for Spice Route" })).toHaveTextContent("Oct 20264 (4 before charges began)CA$0.00");
  expect(within(panel).getByRole("meter", { name: "AI scans used this month by Spice Route" })).toHaveAttribute("aria-valuenow", "9");
  expect(panel).toHaveTextContent("9 of 10 this month");
  expect(panel).toHaveTextContent("Near allowance");
  expect(panel).toHaveTextContent("Latest failure");
  // AI scanning appears in one place only.
  expect(screen.getAllByRole("meter")).toHaveLength(1);
  expect(panel).toHaveTextContent("LlamaIndex credits, at most144");
  // Scanning can still be switched off when charges cannot be loaded; the price is left alone.
  rerender({ data: { ...data, billing: null }, loading: false, error: null, refresh: vi.fn() });
  expect(screen.getByText("Charges could not be loaded right now.")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Set limit and price for Spice Route" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.queryByLabelText("Price per scan (CA$)")).not.toBeInTheDocument();
  fireEvent.click(dialog.getByRole("checkbox"));
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(updateBusinessAiScan).toHaveBeenCalledWith(business.id, { enabled: false, monthlyLimit: 10, priceCents: undefined }));
});

it("offers scan settings only once a business is active (businesses in setup cannot scan yet)", () => {
  openInUsage({ data: { usage: usage(), billing: billing(), generatedAt: "2026-11-25T12:00:00Z" }, loading: false, error: null, refresh: vi.fn() }, { ...business, status: "provisioning", isolation_ready: false });
  expect(screen.queryByRole("button", { name: /Set limit and price/ })).not.toBeInTheDocument();
});

it("keeps AI scanning and email off the business page: they live under Usage and Email", () => {
  render(<BusinessDetail business={business} actions={actions} onBack={vi.fn()}
    report={{ data: { usage: usage(), billing: billing(), generatedAt: "2026-11-25T12:00:00Z" }, loading: false, error: null, refresh: vi.fn() }} />);
  expect(screen.queryByRole("region", { name: "AI scans and charges" })).not.toBeInTheDocument();
  expect(screen.queryByRole("region", { name: "Email" })).not.toBeInTheDocument();
  expect(screen.getByRole("region", { name: "Usage" })).toBeInTheDocument();
});

it("dates activity from the real clock when usage has not loaded", async () => {
  vi.mocked(fetchBusinessActivity).mockResolvedValue([{ at: new Date(Date.now() - 3 * 86400000).toISOString(), actor: null, type: "businesses", operation: "INSERT", statusFrom: null, statusTo: null, changed: [], role: null, memberStatus: null, member: null }]);
  render(<BusinessDetail business={business} actions={actions} onBack={vi.fn()} report={{ data: null, loading: true, error: null, refresh: vi.fn() }} />);
  const activity = await screen.findByRole("region", { name: "Activity" });
  expect(await within(activity).findByText("Business registered")).toBeInTheDocument();
  expect(activity).toHaveTextContent("3 days ago");
});

it("links a business page to its AI scanning under Usage", () => {
  const onOpenScans = vi.fn();
  render(<BusinessDetail business={business} actions={actions} onBack={vi.fn()} onOpenScans={onOpenScans}
    report={{ data: { usage: usage(), billing: billing(), generatedAt: "2026-11-25T12:00:00Z" }, loading: false, error: null, refresh: vi.fn() }} />);
  fireEvent.click(screen.getByRole("button", { name: "AI scanning" }));
  expect(onOpenScans).toHaveBeenCalledTimes(1);
});

it("shows a business's actions once, in its summary, without a second setup and actions panel", () => {
  render(<BusinessDetail business={business} actions={{ ...actions, onBranding: vi.fn() }} onBack={vi.fn()}
    report={{ data: { usage: usage(), billing: billing(), generatedAt: "2026-11-25T12:00:00Z" }, loading: false, error: null, refresh: vi.fn() }} />);
  expect(screen.queryByRole("region", { name: "Setup and actions" })).not.toBeInTheDocument();
  expect(within(screen.getByRole("region", { name: "Business summary" })).getByRole("button", { name: "Branding" })).toBeVisible();
  expect(screen.getAllByRole("button", { name: "Branding" })).toHaveLength(1);
});
