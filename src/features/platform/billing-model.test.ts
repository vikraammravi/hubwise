import { expect, it } from "vitest";
import { DEFAULT_SCAN_PRICE_CENTS, currentMonth, formatCents, parseBilling, priceFromInput, validScanPrice } from "./billing-model";

const row = { business_id: "b", price_cents: 10,
  months: [{ month: "2026-12", scans: 3, unpriced: 1, charge_cents: 20 }, { month: "2026-11", scans: 5, unpriced: 0, charge_cents: 50 }, { month: "bad" }],
  branches: [{ name: "Hub", hub: true, used: 79 }, { name: "North", hub: false, used: 80 }, { name: "South", hub: false, used: 100 }, {}] };

it("parses charges with the current month last and drops malformed entries", () => {
  const [billing] = parseBilling([row, { junk: true }, null])!;
  expect(billing.months.map(entry => entry.month)).toEqual(["2026-11", "2026-12"]);
  expect(currentMonth(billing)).toEqual({ month: "2026-12", scans: 3, unpriced: 1, chargeCents: 20 });
  expect(billing.branches).toHaveLength(3);
});

it("never turns a missing report into zero, and uses the default price without one", () => {
  expect(parseBilling(null)).toBeNull();
  expect(parseBilling({})).toBeNull();
  expect(parseBilling([{ business_id: "b" }])![0].priceCents).toBe(DEFAULT_SCAN_PRICE_CENTS);
  expect(parseBilling([{ business_id: "b", price_cents: 0 }])![0].priceCents).toBe(0);
  expect(currentMonth(undefined)).toBeUndefined();
});

it.each([["0.10", 10], ["$1", 100], ["CA$0.29", 29], [".5", 50], ["10", 1000], ["0", 0], ["", null], ["  ", null],
  ["10.01", null], ["-1", null], ["0.005", null], ["abc", null], ["1,50", null]])("reads the price %j as %j", (text, cents) => {
  expect(priceFromInput(text)).toBe(cents);
});

it("validates and formats prices", () => {
  expect([0, 3, 1000].every(validScanPrice)).toBe(true);
  expect([null, undefined, -1, 1001, 1.5, "10", NaN].some(validScanPrice)).toBe(false);
  expect(formatCents(120)).toBe("CA$1.20");
  expect(formatCents(0)).toBe("CA$0.00");
});
