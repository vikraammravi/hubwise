import { expect, it } from "vitest";
import { receiptFilters, emptyReceipt, extractReceipt, receiptWarnings, validReceiptDetails } from "./domain";
import { invoiceScan, purchaseReceipt } from "@tests/mocks/receipts";
it("maps a scanned invoice to the receipt details staff review", () => {
  const result = extractReceipt(invoiceScan);
  expect(result.details).toEqual(purchaseReceipt.details);
  expect(result.warnings).toEqual(["Only the first two pages are scanned. Check the original for additional pages."]);
});
it("leaves missing or malformed scanned values empty instead of inventing them", () => {
  for (const empty of [{}, null, "text", []]) expect(extractReceipt(empty).details).toEqual(emptyReceipt());
  const result = extractReceipt({ vendor: 12, date: "30/10/2026", currency: "dollars", total: "1,234.50", tax: "about 3", subtotal: Infinity,
    items: [{ description: "  Milk\n 2L ", amount: "7" }, { description: "", amount: null }, "junk", { description: "Bread", quantity: 1e12 }] });
  expect(result.details).toMatchObject({ vendor: "", date: "", currency: "CAD", total: 1234.5, tax: null, subtotal: null });
  expect(result.details.items).toEqual([{ description: "Milk 2L", quantity: null, unitPrice: null, amount: 7 }, { description: "Bread", quantity: null, unitPrice: null, amount: null }]);
  expect(result.warnings).toContain("Check the date: the scanned date could not be read.");
  expect(validReceiptDetails(result.details)).toBe(true);
});
it("keeps a scanned currency only when it is a three-letter code, and caps the item list", () => {
  expect(extractReceipt({ currency: "usd" }).details.currency).toBe("USD");
  const many = extractReceipt({ items: Array.from({ length: 301 }, (_, index) => ({ description: `Item ${index}`, amount: 1 })) });
  expect(many.details.items).toHaveLength(300);
  expect(many.warnings).toContain("Only the first 300 items were kept. Check the original for the rest.");
});
it("flags incorrect totals and missing amounts for review", () => {
  expect(receiptWarnings(purchaseReceipt.details)).toEqual([]);
  expect(receiptWarnings({ ...purchaseReceipt.details, total: 99 })).toContain("Subtotal plus tax does not match the total. Check discounts, tips and other charges.");
  expect(receiptWarnings(emptyReceipt())).toHaveLength(3);
});
it("names the items whose quantity and unit price do not make the amount", () => {
  const warn = (quantity: number | null, unitPrice: number | null, amount: number | null) => receiptWarnings({ ...purchaseReceipt.details, subtotal: null, items: [{ description: "Fine", quantity: 1, unitPrice: 2, amount: 2 }, { description: "Checked", quantity, unitPrice, amount }] });
  expect(warn(4, 85.5, 256.5)).toEqual(["Quantity × unit price does not match the amount: Item 2. Check against the original."]);
  const many = Array.from({ length: 7 }, () => ({ description: "Wrong", quantity: 2, unitPrice: 5, amount: 50 }));
  expect(receiptWarnings({ ...purchaseReceipt.details, subtotal: null, items: many })[0]).toContain("Item 5 and 2 more.");
  // A unit price rounded to the cent, a return, and unknown numbers are fine.
  for (const [quantity, unitPrice, amount] of [[1000, 0.01, 13.3], [-1, 5, -5], [1, null, 7], [null, 5, 7]] as const) expect(warn(quantity, unitPrice, amount)).toEqual([]);
});
it("warns when an extracted invoice item lacks an amount, but not for an empty item list", () => {
  const incomplete = { ...purchaseReceipt.details, items: [{ description: "Item", quantity: 1, unitPrice: 20, amount: null }] };
  expect(receiptWarnings(incomplete)).toContain("Some item amounts are missing. Check all items against the original.");
  expect(receiptWarnings({ ...purchaseReceipt.details, items: [] })).not.toContain("Some item amounts are missing. Check all items against the original.");
});
it("rejects malformed payloads, huge values and nonfinite amounts", () => {
  expect(validReceiptDetails(purchaseReceipt.details)).toBe(true);
  expect(validReceiptDetails({ ...purchaseReceipt.details, total: Infinity })).toBe(false);
  expect(validReceiptDetails({ ...purchaseReceipt.details, items: [{ description: 4 }] })).toBe(false);
  expect(validReceiptDetails(null)).toBe(false);
});

it("validates invoice filters and strips query operators from searches", () => {
 expect(receiptFilters(new URLSearchParams({ category: "Miscellaneous", status: "SAVED", search: "Costco,(status.eq.DRAFT)%" }))).toEqual({ category: "Miscellaneous", status: "SAVED", search: "Costco  status.eq.DRAFT", from: "", to: "" });
 expect(receiptFilters(new URLSearchParams("from=2026-11-01&to=2026-11-01"))).toMatchObject({ from: "2026-11-01", to: "2026-11-01" });
 expect(receiptFilters(new URLSearchParams("from=2026-11-01"))).toMatchObject({ from: "2026-11-01", to: "" });
 for (const query of ["from=2026-02-30", "to=soon", "from=2026-11-02&to=2026-11-01"]) expect(() => receiptFilters(new URLSearchParams(query))).toThrow("Choose a From Date");
 expect(() => receiptFilters(new URLSearchParams({ status: "INVALID" }))).toThrow("Invalid invoice status");
 expect(() => receiptFilters(new URLSearchParams({ category: "Other" }))).toThrow("Invalid invoice category");
});

it("reads thousands separators but leaves decimal commas and impossible dates for staff", () => {
  expect(extractReceipt({ total: "12,50", tax: ",5", subtotal: "1,234,567.89" }).details).toMatchObject({ total: null, tax: null, subtotal: 1234567.89 });
  for (const date of ["2026-02-30", "2026-04-31", "2026-13-01"]) expect(extractReceipt({ date }).details.date).toBe("");
  expect(extractReceipt({ date: "2028-02-29" }).details.date).toBe("2028-02-29");
  expect(receiptWarnings({ ...purchaseReceipt.details, date: "2026-02-30" })).toContain("Enter the invoice date.");
});

