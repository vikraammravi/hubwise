import { expect, it } from "vitest";
import { describeActivity, parseActivity, visibleActivity } from "./activity";

const at = "2026-11-28T10:00:00Z";
const event = (overrides: Record<string, unknown>) => parseActivity([{ at, actor: "owner@platform.example", type: "businesses", operation: "UPDATE", ...overrides }])[0];

it("drops malformed events and keeps only known fields", () => {
  expect(parseActivity([{ at: "not a date", type: "businesses", operation: "UPDATE" }, { at, type: "businesses", operation: "MERGE" }, "junk", null])).toEqual([]);
  expect(parseActivity("nope")).toEqual([]);
  expect(event({ changed: ["settings.branding", 7] }).changed).toEqual(["settings.branding"]);
});

it.each([
  [{ operation: "INSERT" }, "Business registered", "good"],
  [{ status_from: "provisioning", status_to: "active" }, "Business activated", "good"],
  [{ status_from: "active", status_to: "suspended" }, "Access suspended", "warn"],
  [{ status_from: "suspended", status_to: "active" }, "Access restored", "good"],
  [{ status_from: "active", status_to: "active", changed: ["settings.branding", "settings.invoice_contact"] }, "Branding, Invoice details updated", "neutral"],
  [{ changed: ["settings.ai_scan"] }, "AI scanning updated", "neutral"],
  [{ changed: ["mystery"] }, "Details updated", "neutral"],
  [{ status_from: "suspended", status_to: "provisioning" }, "Status changed to provisioning", "neutral"],
  [{ type: "owner_invitation", operation: "INSERT" }, "Admin invitation sent", "neutral"],
  [{ type: "new_business_owner", operation: "INSERT", member: "admin@example.com" }, "Admin accepted the invitation", "good"],
  [{ type: "business_memberships", operation: "INSERT", role: "BRANCH_MANAGER", member: "m@example.com" }, "Branch manager added", "good"],
  [{ type: "business_memberships", operation: "UPDATE", member_status: "inactive" }, "Member inactive", "neutral"],
])("describes %j as %s", (overrides, title, tone) => {
  const line = describeActivity(event(overrides));
  expect(line).toMatchObject({ title, tone, actor: "owner@platform.example", at });
});

it("shows who was added as the detail", () => {
  expect(describeActivity(event({ type: "business_memberships", operation: "INSERT", role: "CENTRAL_ADMIN", member: "admin@example.com" }))).toMatchObject({ title: "Admin added", detail: "admin@example.com" });
});

it("leaves out the separate acceptance record, which duplicates the admin being added", () => {
  const events = parseActivity([{ at, type: "new_business_owner", operation: "INSERT" }, { at, type: "business_memberships", operation: "INSERT", role: "CENTRAL_ADMIN" }]);
  expect(visibleActivity(events).map(item => item.type)).toEqual(["business_memberships"]);
});
