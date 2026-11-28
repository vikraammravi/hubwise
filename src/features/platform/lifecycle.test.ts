import { expect, it } from "vitest";
import { lifecycleActionFor } from "./lifecycle";

it.each([
  [{ slug: "maple", status: "provisioning", isolation_ready: false }, "delete"],
  [{ slug: "maple", status: "active", isolation_ready: true }, "suspend"],
  [{ slug: "maple", status: "suspended", isolation_ready: true }, "restore"],
  [{ slug: "maple", status: "active", isolation_ready: false }, null],
  [{ slug: "ahaa", status: "active", isolation_ready: true }, null],
  [{ slug: "aaha", status: "provisioning", isolation_ready: false }, null],
])("offers %j the action %s", (business, action) => {
  expect(lifecycleActionFor(business)).toBe(action);
});
