import { roundReceiptAmount, type PurchaseReceipt } from "./domain";

export type CombinedItem = { key: string; description: string; quantity: number | null; unitPrice: number | null; amount: number | null };
type Totals = { subtotal: number | null; tax: number | null; total: number | null };
export type VendorGroup = Totals & {
  key: string; vendor: string; otherNames: string[]; currency: string;
  receipts: PurchaseReceipt[]; items: CombinedItem[]; withoutItems: number; repeatedNumbers: string[];
};

// Not "co" or "company": "Pita Co" may not be "Pita", and the user can join names but not split them.
const companyEndings = new Set(["inc", "incorporated", "ltd", "limited", "corp", "corporation", "llc"]);
const tidy = (text: string) => text.replace(/\s+/g, " ").trim();

/** The same vendor however it was typed: "PITAMA FOODS", "Pitama Foods Inc." and "PitamaFoods" all match. */
export function vendorKey(name: string): string {
  const words = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[.'’]/g, "").split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  while (words.length > 1 && companyEndings.has(words[words.length - 1])) words.pop();
  return words.join("");
}

/** Adds amounts; unknown if any one of them is missing, so a partial sum is never shown as the total. */
function sum(values: (number | null)[]): number | null {
  if (!values.length || values.some(value => value === null)) return null;
  return roundReceiptAmount(values.reduce<number>((total, value) => total + value!, 0));
}
const totals = (rows: Totals[]): Totals => ({ subtotal: sum(rows.map(row => row.subtotal)), tax: sum(rows.map(row => row.tax)), total: sum(rows.map(row => row.total)) });

function groupBy<T>(rows: T[], keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) groups.set(keyOf(row), [...groups.get(keyOf(row)) ?? [], row]);
  return groups;
}

/** The same item at the same unit price becomes one line, as in the kitchen's combined invoices. */
function combineItems(receipts: PurchaseReceipt[]): CombinedItem[] {
  const items = receipts.flatMap(receipt => receipt.details.items);
  return [...groupBy(items, item => `${tidy(item.description).toLowerCase()}|${item.unitPrice ?? ""}`)].map(([key, same]) => ({
    key, description: tidy(same[0].description) || "Item", unitPrice: same[0].unitPrice,
    quantity: sum(same.map(item => item.quantity)), amount: sum(same.map(item => item.amount)),
  })).sort((a, b) => a.description.localeCompare(b.description) || (a.unitPrice ?? 0) - (b.unitPrice ?? 0));
}

/** Invoice numbers that look uploaded twice: used again by the same vendor, or by a joined vendor on the same date. */
function repeatedNumbers(receipts: PurchaseReceipt[]): string[] {
  const numbered = receipts.filter(row => tidy(row.details.invoiceNumber));
  return [...groupBy(numbered, row => tidy(row.details.invoiceNumber).toLowerCase()).values()]
    .filter(same => [(row: PurchaseReceipt) => vendorKey(row.details.vendor), (row: PurchaseReceipt) => row.details.date].some(of => groupBy(same, of).size < same.length))
    .map(same => tidy(same[0].details.invoiceNumber));
}

/** These invoices as one, shown under the vendor spelling used most often. They must share a currency. */
export function combineReceipts(key: string, receipts: PurchaseReceipt[]): VendorGroup {
  const names = [...groupBy(receipts, row => tidy(row.details.vendor))].sort((a, b) => b[1].length - a[1].length).map(([name]) => name);
  return {
    key, vendor: names[0] || "Not entered", otherNames: names.slice(1), currency: receipts[0]?.details.currency ?? "CAD", receipts, items: combineItems(receipts),
    withoutItems: receipts.filter(row => !row.details.items.length).length,
    repeatedNumbers: repeatedNumbers(receipts),
    ...totals(receipts.map(row => row.details)),
  };
}

/** The invoices of several vendors the user chose to treat as one, oldest first. */
export function receiptsOf(groups: VendorGroup[]): PurchaseReceipt[] {
  return groups.flatMap(group => group.receipts).sort((a, b) => a.details.date.localeCompare(b.details.date) || a.created_at.localeCompare(b.created_at));
}

/** One group per vendor and currency. Only completed invoices count: a draft's amounts have not been checked yet. */
export function combineByVendor(rows: PurchaseReceipt[]): { groups: VendorGroup[]; drafts: number; totals: (Totals & { currency: string })[] } {
  const completed = rows.filter(row => row.status === "SAVED");
  const groups = [...groupBy(completed, row => `${vendorKey(row.details.vendor)}|${row.details.currency}`)].map(([key, receipts]) => combineReceipts(key, receipts))
    .sort((a, b) => a.vendor.localeCompare(b.vendor, undefined, { sensitivity: "base" }) || a.currency.localeCompare(b.currency));
  return {
    groups, drafts: rows.length - completed.length,
    totals: [...groupBy(groups, group => group.currency)].map(([currency, same]) => ({ currency, ...totals(same) })),
  };
}
