import { expect, it } from "vitest";
import { purchaseReceipt } from "@tests/mocks/receipts";
import { byInvoiceDate, combineReceipts, itemKey, itemName, vendorKey } from "./combine";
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
  expect(combined.items.map(({ description, quantity, prices, amount }) => [description, quantity, prices, amount])).toEqual([["Naan", 6, [{ price: 5, quantity: 5 }, { price: 6, quantity: 1 }], 31]]);
});

it("treats the same item as one however the invoice worded it", () => {
  const same = (...names: string[]) => expect(new Set(names.map(name => itemKey(itemName(name)))).size, names.join(" / ")).toBe(1);
  same("17AM: Sona Masoori Rice 20lb", "17AM:Sona Masoori Rice 20lb Sold as: EACH (20lb)", "17AM:Sona Masoori Rice 20 LBS\nSold as: EACH (20lb)");
  same("9x6 Plastic Hinged Connected Lid Containers-LR EP28", "9×6 Plastic hinged connected Lid containers LR EP28");
  same("6 Piece Cutlery Kit Medium Weight 500ct-Value +", "6 Piece Cutlery Kit Medium Weight 500ct value");
  expect(itemName("6RS:Ajwain 5lb Sold as: EACH (5lb) | Case: 8 pcs/case")).toBe("6RS:Ajwain 5lb");
});

it("keeps items apart when adding them up would be wrong", () => {
  const differ = (...names: string[]) => expect(new Set(names.map(name => itemKey(itemName(name)))).size, names.join(" / ")).toBe(names.length);
  differ("1SS:Blanched Peanut 50 LB Sold as: EACH (50lb)", "1SS:Blanched Peanut 55 LB Sold as: EACH (55lb)");
  differ("Goli Soda Sold as: CASE (24pcs)", "Goli Soda Sold as: CASE (12pcs)", "Goli Soda Sold as: EACH", "Goli Soda Sold as: EACH (300ml)");
  differ("4oz Soup Paper Cups", "8oz Soup Paper Cups", "4oz Lids For Soup Paper Cups");
  differ("1.5oz Lid", "15oz Lid", "1 5oz Lid");
  differ("Ajwain 15lb Sold as: EACH (5lb)", "Ajwain 15lb");
  // Two items scanned into one description: the second stays visible.
  expect(itemName("Peanut 55 LB\nSold as: EACH (55lb)\nRice 20lb\nSold as: EACH (20lb)")).toBe("Peanut 55 LB Rice 20lb");
});

it("joins a misread name only at the same price, and unnamed lines only at one price", () => {
  const lines = (...items: [string, number][]) => combineReceipts([invoice("1", { items: items.map(([description, unitPrice]) => ({ description, quantity: 1, unitPrice, amount: unitPrice })) })]).items.map(item => [item.description, item.quantity]);
  expect(lines(["Ajwain 5lb", 15], ["Ajwaln 5lb", 15], ["Milk 41 (Bag)", 9.25], ["Milk 4l (Bag)", 9.25])).toEqual([["Ajwain 5lb", 2], ["Milk 41 (Bag)", 2]]);
  expect(lines(["Coke 2L", 3], ["Coke 21", 40])).toHaveLength(2);
  expect(lines(["", 3], ["---", 3], ["", 8])).toEqual([["Item", 2], ["Item", 1]]);
});

it("keeps one name apart when a price is more than double another", () => {
  const lines = (...rows: [number | null, number | null][]) => combineReceipts([invoice("1", { items: rows.map(([quantity, unitPrice]) => ({ description: "Goli Soda", quantity, unitPrice, amount: 1 })) })]).items
    .map(({ quantity, prices, apart }) => [quantity, prices.map(at => at.price), apart]);
  expect(lines([3, 2], [1, 45])).toEqual([[3, [2], true], [1, [45], true]]);
  expect(lines([1, 10], [2, 20], [1, 15])).toEqual([[4, [10, 15, 20], false]]);
  // Free, unpriced and returned items belong to the item while it has one price level.
  expect(lines([1, 10], [1, null], [1, 0], [-1, 10])).toEqual([[2, [0, 10, null], false]]);
  expect(lines([1, 2], [1, 45], [1, null])).toEqual([[1, [2], true], [1, [45], true], [1, [null], true]]);
  expect(lines([1, null])).toEqual([[1, [null], false]]);
});

it("names items whose quantity and price do not make the amount", () => {
  const combined = combineReceipts([invoice("A-1", { items: [{ description: "Peanut Sold as: EACH", quantity: 4, unitPrice: 85.5, amount: 256.5 }, { description: "Rice", quantity: 2, unitPrice: 18, amount: 36 }] })]);
  expect(combined.wrongItems).toEqual([{ invoice: "A-1", item: "Peanut" }]);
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
