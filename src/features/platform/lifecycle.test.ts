import { expect, it } from "vitest";
import { canDeleteBusiness, deleteConfirmed, lifecycleActionFor } from "./lifecycle";

it.each([
  [{ slug: "maple", status: "provisioning", isolation_ready: false }, "delete"],
  [{ slug: "maple", status: "active", isolation_ready: true }, "suspend"],
  [{ slug: "maple", status: "suspended", isolation_ready: true }, "restore"],
  [{ slug: "maple", status: "active", isolation_ready: false }, null],
  [{ slug: "ahaa", status: "active", isolation_ready: true }, "suspend"],
  [{ slug: "ahaa", status: "suspended", isolation_ready: true }, "restore"],
  [{ slug: "aaha", status: "provisioning", isolation_ready: false }, null],
])("offers %j the action %s", (business, action) => {
  expect(lifecycleActionFor(business)).toBe(action);
});

it("allows deleting with all data only a suspended business, Ahaa included", () => {
  expect(canDeleteBusiness({ slug: "maple", status: "suspended" })).toBe(true);
  expect(canDeleteBusiness({ slug: "maple", status: "active" })).toBe(false);
  expect(canDeleteBusiness({ slug: "maple", status: "provisioning" })).toBe(false);
  expect(canDeleteBusiness({ slug: "ahaa", status: "suspended" })).toBe(true);
  expect(canDeleteBusiness({ slug: "ahaa", status: "active" })).toBe(false);
});

it("accepts the business name typed back regardless of spacing and case", () => {
  expect(deleteConfirmed("Spice Route Kitchens", " spice  route KITCHENS ")).toBe(true);
  expect(deleteConfirmed("Spice Route Kitchens", "Spice Route")).toBe(false);
  expect(deleteConfirmed("Spice Route Kitchens", undefined)).toBe(false);
});
