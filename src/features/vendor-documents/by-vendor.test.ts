import { expect, it } from "vitest";
import { purchaseReceipt } from "@tests/mocks/receipts";
import { combineByVendor, receiptsOf, combineReceipts, vendorKey } from "./by-vendor";
import { receiptPeriod, type PurchaseReceipt, type ReceiptDetails } from "./domain";

const invoice = (id: string, details: Partial<ReceiptDetails>, status: PurchaseReceipt["status"] = "SAVED"): PurchaseReceipt => ({ ...purchaseReceipt, id, status, details: { ...purchaseReceipt.details, invoiceNumber: id, ...details } });

it("recognises the same vendor however it was typed", () => {
  for (const name of ["PITAMA\nFOODS", "Pitama Foods", "Pitama Foods Inc", "Pitama  Foods, Inc.", "Pitama Foods Ltd"]) expect(vendorKey(name)).toBe("pitamafoods");
  expect(vendorKey("Foods UP")).toBe(vendorKey("FOODSUP INC."));
  expect(vendorKey("Pitama")).not.toBe(vendorKey("Pitama Foods"));
  expect(vendorKey("Pita Co")).not.toBe(vendorKey("Pita"));
  expect(vendorKey("Inc")).toBe("inc");
  expect(vendorKey("Café Olé")).toBe("cafeole");
  // Vowel signs are part of the name in other scripts.
  expect(vendorKey("काला")).not.toBe(vendorKey("कीली"));
});

it("adds up one vendor's invoices and items, without rounding drift", () => {
  const { groups } = combineByVendor([
    invoice("1", { vendor: "PITAMA\nFOODS", subtotal: 0.1, tax: 0, total: 0.1, items: [{ description: "Naan", quantity: 2, unitPrice: 5, amount: 10 }] }),
    invoice("2", { vendor: "Pitama Foods Inc", subtotal: 0.2, tax: 0, total: 0.2, items: [{ description: " naan ", quantity: 3, unitPrice: 5, amount: 15 }, { description: "Naan", quantity: 1, unitPrice: 6, amount: 6 }] }),
    invoice("3", { vendor: "Pitama Foods Inc", subtotal: 0, tax: 0, total: 0, items: [] }),
  ]);
  expect(groups).toHaveLength(1);
  expect(groups[0]).toMatchObject({ vendor: "Pitama Foods Inc", otherNames: ["PITAMA FOODS"], subtotal: 0.3, total: 0.3, withoutItems: 1, repeatedNumbers: [] });
  expect(groups[0].items.map(({ description, quantity, unitPrice, amount }) => [description, quantity, unitPrice, amount])).toEqual([["Naan", 5, 5, 25], ["Naan", 1, 6, 6]]);
});

it("keeps drafts out and currencies apart, and never shows a partial sum", () => {
  const result = combineByVendor([
    invoice("1", { vendor: "CadFour", total: 10, tax: null }), invoice("2", { vendor: "CadFour", total: 5 }),
    invoice("3", { vendor: "CadFour", total: 7, currency: "USD" }), invoice("4", { vendor: "CadFour", total: 99 }, "DRAFT"),
  ]);
  expect(result.drafts).toBe(1);
  expect(result.groups.map(group => [group.currency, group.total, group.tax])).toEqual([["CAD", 15, null], ["USD", 7, 2.6]]);
  expect(result.totals.map(row => [row.currency, row.total])).toEqual([["CAD", 15], ["USD", 7]]);
});

it("joins chosen vendors oldest first and points out an invoice that looks uploaded twice", () => {
  const { groups } = combineByVendor([invoice("A-1", { vendor: "Pitama Foods", date: "2026-11-20" }), invoice("a-1", { vendor: "Pitama", date: "2026-11-05" })]);
  expect(groups).toHaveLength(2);
  const joined = combineReceipts("joined", receiptsOf(groups));
  expect(joined.receipts.map(row => row.id)).toEqual(["a-1", "A-1"]);
  expect(joined.total).toBe(45.2);
  // Two suppliers may well both have an invoice A-1; on the same day it is probably one invoice uploaded twice.
  expect(joined.repeatedNumbers).toEqual([]);
  const sameDay = [invoice("A-1", { vendor: "Pitama Foods" }), invoice("a-1", { vendor: "Pitama" })];
  expect(combineReceipts("joined", sameDay).repeatedNumbers).toEqual(["A-1"]);
  const sameVendor = [invoice("A-1", { date: "2026-11-05" }), invoice("a-1", { date: "2026-11-20" })];
  expect(combineReceipts("joined", sameVendor).repeatedNumbers).toEqual(["A-1"]);
});

it("needs two real dates in order", () => {
  expect(receiptPeriod(new URLSearchParams("from=2026-11-01&to=2026-11-01"))).toEqual({ from: "2026-11-01", to: "2026-11-01" });
  for (const query of ["", "from=2026-11-01", "from=2026-02-30&to=2026-03-01", "from=2026-11-02&to=2026-11-01"]) expect(() => receiptPeriod(new URLSearchParams(query))).toThrow("Choose a From Date");
});
