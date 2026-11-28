import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { platformBusinesses } from "@tests/mocks/platform";
import { fetchBusinessActivity, updateBusinessAiScan } from "../data";
import { parseBusinessUsage } from "../usage-model";
import { BusinessUsageCard } from "./BusinessUsageCard";
import { BusinessDetail } from "./BusinessDetail";
import type { BusinessActions } from "./BusinessCard";

vi.mock("../data", async importOriginal => ({ ...await importOriginal<typeof import("../data")>(), updateBusinessAiScan: vi.fn(), fetchBusinessActivity: vi.fn() }));

const business = { ...platformBusinesses[1], id: "11111111-1111-4111-8111-111111111111", name: "Spice Route", status: "active" as const, isolation_ready: true, owner_assigned: true, created_at: "2026-09-01T00:00:00Z" };
const now = Date.parse("2026-11-25T12:00:00Z");
const usage = (scan: Record<string, unknown> = {}) => parseBusinessUsage([{
  business_id: business.id, last_activity_at: "2026-11-24T12:00:00Z",
  ai_scan: { enabled: true, monthly_limit: 10, this_month: 9, succeeded: 8, failed: 1, months: [{ month: "2026-10", count: 4 }, { month: "2026-11", count: 9 }], ...scan },
  features: { orders: { recent: 12, total: 40, last_at: "2026-11-24T10:00:00Z" } },
  people: { members: 4, active_7d: 3, active_30d: 4 }, branches: 2,
  setup: { admin_signed_in: true, branch_added: true, catalog_added: true, first_order: true, first_invoice: false },
}]);
const actions: BusinessActions = { inviteEnabled: true, assignEnabled: true, activationEnabled: true, invitationStatusUnknown: false, businessAppOrigin: null,
  onSetUpAdmin: vi.fn(), onReissue: vi.fn(), onRevoke: vi.fn(), onActivate: vi.fn(), onResolve: vi.fn() };

beforeEach(() => {
  vi.mocked(updateBusinessAiScan).mockResolvedValue();
  vi.mocked(fetchBusinessActivity).mockResolvedValue([]);
});

it("summarises a business's setup, AI scanning and feature use without amounts", () => {
  render(<BusinessUsageCard business={business} usage={usage()[0]} now={now} />);
  expect(screen.getByText("4/5")).toBeInTheDocument();
  expect(screen.getByText(/of 10 this month/)).toBeInTheDocument();
  expect(screen.getByText("Near allowance")).toBeInTheDocument();
  expect(screen.getByRole("meter", { name: "AI scans used this month by Spice Route" })).toHaveAttribute("aria-valuenow", "9");
  expect(screen.getByText("Orders").closest("li")).toHaveTextContent("12 · yesterday");
  expect(screen.getByText("Catering").closest("li")).toHaveTextContent("Not used yet");
  expect(screen.getByText("No scans yet")).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/\$/);
});

it("lets a superadmin change AI scanning from the business page", async () => {
  const refresh = vi.fn();
  render(<BusinessDetail business={business} actions={actions} canManageScans onBack={vi.fn()}
    report={{ data: { usage: usage({ enabled: false, this_month: 0 }), generatedAt: "2026-11-25T12:00:00Z" }, loading: false, error: null, refresh }} />);
  expect(screen.getByText("Off")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Manage AI scanning for Spice Route" }));
  const dialog = within(screen.getByRole("dialog"));
  fireEvent.click(dialog.getByRole("checkbox"));
  fireEvent.change(dialog.getByLabelText("Monthly allowance"), { target: { value: "abc" } });
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  expect(await dialog.findByText(/whole number/)).toBeInTheDocument();
  expect(updateBusinessAiScan).not.toHaveBeenCalled();
  fireEvent.change(dialog.getByLabelText("Monthly allowance"), { target: { value: "50" } });
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(updateBusinessAiScan).toHaveBeenCalledWith(business.id, { enabled: true, monthlyLimit: 50 }));
  expect(await screen.findByText("AI scanning updated for Spice Route.")).toBeInTheDocument();
  expect(refresh).toHaveBeenCalledWith(true);
});

it("offers scan settings only once a business is active (businesses in setup cannot scan yet)", () => {
  render(<BusinessDetail business={{ ...business, status: "provisioning", isolation_ready: false }} actions={actions} canManageScans onBack={vi.fn()}
    report={{ data: { usage: usage(), generatedAt: "2026-11-25T12:00:00Z" }, loading: false, error: null, refresh: vi.fn() }} />);
  expect(screen.queryByRole("button", { name: /Manage AI scanning/ })).not.toBeInTheDocument();
});

it("dates activity from the real clock when usage has not loaded", async () => {
  vi.mocked(fetchBusinessActivity).mockResolvedValue([{ at: new Date(Date.now() - 3 * 86400000).toISOString(), actor: null, type: "businesses", operation: "INSERT", statusFrom: null, statusTo: null, changed: [], role: null, memberStatus: null, member: null }]);
  render(<BusinessDetail business={business} actions={actions} canManageScans onBack={vi.fn()} report={{ data: null, loading: true, error: null, refresh: vi.fn() }} />);
  const activity = await screen.findByRole("region", { name: "Activity" });
  expect(await within(activity).findByText("Business registered")).toBeInTheDocument();
  expect(activity).toHaveTextContent("3 days ago");
});
