import { expect, it } from "vitest";
import { businessHealth, byHealth } from "./health";
import { parseBusinessUsage } from "./usage-model";

const now = Date.parse("2026-11-28T12:00:00Z");
const ago = (days: number) => new Date(now - days * 86400000).toISOString();
const allSetUp = { admin_signed_in: true, branch_added: true, catalog_added: true, first_order: true, first_invoice: true };
const usage = (overrides: Record<string, unknown> = {}) => parseBusinessUsage([{
  business_id: "b", last_activity_at: ago(1), people: { members: 3, active_7d: 2, active_30d: 3 }, setup: allSetUp,
  ai_scan: { enabled: true, monthly_limit: 100, this_month: 10 }, ...overrides,
}])[0];
const active = { status: "active" as const, created_at: ago(90), owner_assigned: true };

it("calls an active, set-up, recently used business healthy", () => {
  expect(businessHealth(active, usage(), now)).toEqual({ level: "good", label: "Healthy", reasons: ["Active and set up"] });
});

it("puts a business on watch for short quiet spells, missing setup or a nearly used scan allowance", () => {
  expect(businessHealth(active, usage({ last_activity_at: ago(4) }), now)).toMatchObject({ level: "watch", reasons: ["No activity for 4 days"] });
  expect(businessHealth(active, usage({ people: { members: 3, active_7d: 0, active_30d: 2 } }), now).reasons).toEqual(["Nobody signed in this week"]);
  expect(businessHealth(active, usage({ setup: { ...allSetUp, first_invoice: false } }), now).reasons).toEqual(["Setup 4/5: next first invoice"]);
  expect(businessHealth(active, usage({ ai_scan: { enabled: true, monthly_limit: 10, this_month: 8 } }), now).reasons).toEqual(["AI scans at 8/10 this month"]);
});

it("marks a business at risk after two quiet weeks, no sign-ins for a month, or no activity at all, listing every reason", () => {
  expect(businessHealth(active, usage({ last_activity_at: ago(20) }), now)).toMatchObject({ level: "risk", reasons: ["No activity for 20 days"] });
  expect(businessHealth(active, usage({ last_activity_at: null, people: { members: 1, active_7d: 0, active_30d: 0 } }), now).reasons)
    .toEqual(["No activity yet", "Nobody signed in for 30 days"]);
});

it("treats setup and suspension separately", () => {
  expect(businessHealth({ status: "suspended", created_at: ago(30), owner_assigned: true }, usage(), now).level).toBe("paused");
  expect(businessHealth({ status: "provisioning", created_at: ago(2), owner_assigned: false }, undefined, now)).toMatchObject({ level: "watch", reasons: ["No admin yet: invite one"] });
  expect(businessHealth({ status: "provisioning", created_at: ago(9), owner_assigned: false }, undefined, now)).toMatchObject({ level: "risk", reasons: ["No admin 9 days after registration", "No admin yet: invite one"] });
  const invitation = (state: string, expires: number) => ({ name: "A", email: "a@example.com", state, created_at: ago(3), expires_at: new Date(now + expires * 86400000).toISOString(), completed_at: null }) as never;
  expect(businessHealth({ status: "provisioning", created_at: ago(9), owner_assigned: false, invitation: invitation("issued", 2) }, undefined, now).reasons)
    .toEqual(["No admin 9 days after registration", "Invitation sent: waiting for the admin to accept"]);
  expect(businessHealth({ status: "provisioning", created_at: ago(2), owner_assigned: false, invitation: invitation("issued", -1) }, undefined, now).reasons).toEqual(["Invitation expired: send a new one"]);
  expect(businessHealth({ status: "provisioning", created_at: ago(2), owner_assigned: false, invitation: invitation("processing", 2) }, undefined, now).reasons).toEqual(["Invitation interrupted: resolve it"]);
  expect(businessHealth({ status: "provisioning", created_at: ago(9), owner_assigned: true }, undefined, now).reasons).toEqual(["Admin ready: activate the business"]);
});

it("sorts the most serious first, then by name", () => {
  const entry = (name: string, level: "good" | "watch" | "risk" | "paused") => ({ name, health: { level, label: "", reasons: [] } });
  expect([entry("B", "good"), entry("A", "risk"), entry("C", "paused"), entry("A2", "watch"), entry("A1", "watch")].sort(byHealth).map(item => item.name))
    .toEqual(["A", "A1", "A2", "B", "C"]);
});

it("gives a business registered this week time to start before flagging it", () => {
  const fresh = { status: "active" as const, created_at: ago(2), owner_assigned: true };
  expect(businessHealth(fresh, usage({ last_activity_at: null, people: { members: 1, active_7d: 0, active_30d: 0 } }), now))
    .toMatchObject({ level: "watch", reasons: ["No activity yet", "Nobody has signed in yet"] });
});

it("watches a business whose scans keep failing, unless its scanning is off", () => {
  const scans = { businessId: "b", succeeded: 0, failed: 2, refunded: 2, problemsInRow: 2, lastFailureAt: ago(0), lastFailureReason: "key_rejected" as const };
  expect(businessHealth(active, usage(), now, scans)).toMatchObject({ level: "watch", reasons: ["2 scans in a row stopped by a scanner problem"] });
  expect(businessHealth(active, usage({ ai_scan: { enabled: false } }), now, scans).level).toBe("good");
});
