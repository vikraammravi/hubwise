import { expect, it } from "vitest";
import { purchaseReceipt } from "@tests/mocks/receipts";
import { byInvoiceDate, combineReceipts, vendorKey } from "./combine";
import type { PurchaseReceipt, ReceiptDetails } from "./domain";

const invoice = (id: string, details: Partial<ReceiptDetails>): PurchaseReceipt => ({ ...purchaseReceipt, id, status: "SAVED", details: { ...purchaseReceipt.details, invoiceNumber: id, ...details } });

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

it("adds up invoices and items without rounding drift, naming every vendor spelling", () => {
  const combined = combineReceipts([
    invoice("1", { vendor: "PITAMA\nFOODS", subtotal: 0.1, tax: 0, total: 0.1, items: [{ description: "Naan", quantity: 2, unitPrice: 5, amount: 10 }] }),
    invoice("2", { vendor: "Pitama Foods Inc", subtotal: 0.2, tax: 0, total: 0.2, items: [{ description: " naan ", quantity: 3, unitPrice: 5, amount: 15 }, { description: "Naan", quantity: 1, unitPrice: 6, amount: 6 }] }),
    invoice("3", { vendor: "Pitama Foods Inc", subtotal: 0, tax: 0, total: 0, items: [] }),
  ]);
  expect(combined).toMatchObject({ names: ["Pitama Foods Inc", "PITAMA FOODS"], subtotal: 0.3, total: 0.3, withoutItems: 1, repeatedNumbers: [] });
  expect(combined.items.map(({ description, quantity, unitPrice, amount }) => [description, quantity, unitPrice, amount])).toEqual([["Naan", 5, 5, 25], ["Naan", 1, 6, 6]]);
});

it("never shows a partial sum", () => {
  expect(combineReceipts([invoice("1", { total: 10, tax: null }), invoice("2", { total: 5 })])).toMatchObject({ total: 15, tax: null });
  expect(combineReceipts([]).total).toBeNull();
});

it("points out an invoice that looks uploaded twice", () => {
  const repeated = (a: Partial<ReceiptDetails>, b: Partial<ReceiptDetails>) => combineReceipts([invoice("A-1", a), invoice("a-1", b)]).repeatedNumbers;
  // Two suppliers may well both have an invoice A-1; on the same day it is probably one invoice uploaded twice.
  expect(repeated({ vendor: "Pitama Foods", date: "2026-11-20" }, { vendor: "Pitama", date: "2026-11-05" })).toEqual([]);
  expect(repeated({ vendor: "Pitama Foods" }, { vendor: "Pitama" })).toEqual(["A-1"]);
  expect(repeated({ date: "2026-11-05" }, { date: "2026-11-20" })).toEqual(["A-1"]);
});

it("orders by invoice date, oldest first", () => {
  expect([invoice("new", { date: "2026-11-20" }), invoice("old", { date: "2026-11-05" })].sort(byInvoiceDate).map(row => row.id)).toEqual(["old", "new"]);
});
