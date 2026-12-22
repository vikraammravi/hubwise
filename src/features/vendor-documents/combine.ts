import { roundReceiptAmount, type PurchaseReceipt } from "./domain";

export type CombinedItem = { key: string; description: string; quantity: number | null; amount: number | null;
  /** Each different unit price paid, lowest first. */
  prices: number[] };
type Totals = { subtotal: number | null; tax: number | null; total: number | null };
export type CombinedReceipts = Totals & {
  /** Every vendor spelling, the most used first. */
  names: string[]; currency: string; items: CombinedItem[]; withoutItems: number; repeatedNumbers: string[];
};

// Not "co" or "company": "Pita Co" may not be "Pita".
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

/**
 * The item without its packing note: "Ajwain 5lb Sold as: EACH (5lb) | Case: 8 pcs/case" is "Ajwain 5lb".
 * A case stays marked, and so does a size the name leaves out, because those are not the same thing to add up.
 */
export function itemName(description: string): string {
  return tidy(description.replace(/\|?\s*\bcase:\s*\d+\s*\p{L}*\s*\/\s*case\b/giu, " ")
    .replace(/\|?\s*\bsold as:\s*(\p{L}+)\s*(?:\(([^)]*)\))?/giu, (_, unit: string, size: string | undefined, at: number, text: string) => {
      const each = unit.toLowerCase() === "each";
      if (each && (!size || ` ${itemKey(text.slice(0, at))} `.includes(` ${itemKey(size)} `))) return " ";
      return ` (${[each ? "" : unit.toLowerCase(), size].filter(Boolean).join(" of ")})`;
    }));
}

/** The same item however it was typed: capitals, punctuation, and "10 LB" for "10lb". */
export function itemKey(name: string): string {
  return name.normalize("NFKC").toLowerCase().replace(/×/g, "x").split(/[^\p{L}\p{M}\p{N}.]+|\.(?!\d)|(?<!\d)\./u).filter(Boolean).join(" ")
    .replace(/(\d) ?x ?(?=\d)/g, "$1x").replace(/(\d) (?=(?:lbs?|kg|g|oz|ml|l|ct|pcs?)\b)/g, "$1").replace(/(\d(?:lb|pc))s\b/g, "$1");
}
/** Letters and digits a scan mistakes for each other: "Ajwaln" for "Ajwain", "41" for "4l". */
const scanKey = (key: string) => key.replace(/[il]/g, "1").replace(/o/g, "0");

/** The same item becomes one line, whatever each invoice charged for it. A name that only looks like a scan mistake must also match in price. */
function combineItems(receipts: PurchaseReceipt[]): CombinedItem[] {
  const items = receipts.flatMap(receipt => receipt.details.items);
  const lines: [string, typeof items][] = [];
  // Lines with no name may be anything, so only those at one price are joined.
  for (const [key, same] of groupBy(items, item => itemKey(itemName(item.description)) || `|${item.unitPrice ?? ""}`)) {
    const misread = lines.find(([other, rows]) => scanKey(other) === scanKey(key) && rows.some(row => row.unitPrice !== null && same.some(item => item.unitPrice === row.unitPrice)));
    if (misread) misread[1].push(...same); else lines.push([key, [...same]]);
  }
  return lines.map(([key, same]) => ({
    key, description: itemName(same[0].description) || "Item",
    prices: [...new Set(same.flatMap(item => item.unitPrice ?? []))].sort((a, b) => a - b),
    quantity: sum(same.map(item => item.quantity)), amount: sum(same.map(item => item.amount)),
  })).sort((a, b) => a.description.localeCompare(b.description));
}

/** Invoice numbers that look uploaded twice: used again by the same vendor, or by a joined vendor on the same date. */
function repeatedNumbers(receipts: PurchaseReceipt[]): string[] {
  const numbered = receipts.filter(row => tidy(row.details.invoiceNumber));
  return [...groupBy(numbered, row => tidy(row.details.invoiceNumber).toLowerCase()).values()]
    .filter(same => [(row: PurchaseReceipt) => vendorKey(row.details.vendor), (row: PurchaseReceipt) => row.details.date].some(of => groupBy(same, of).size < same.length))
    .map(same => tidy(same[0].details.invoiceNumber));
}

/** These invoices as one. They must share a currency. */
export function combineReceipts(receipts: PurchaseReceipt[]): CombinedReceipts {
  const names = [...groupBy(receipts, row => tidy(row.details.vendor))].sort((a, b) => b[1].length - a[1].length).map(([name]) => name || "Not entered");
  return {
    names, currency: receipts[0]?.details.currency ?? "CAD", items: combineItems(receipts),
    withoutItems: receipts.filter(row => !row.details.items.length).length,
    repeatedNumbers: repeatedNumbers(receipts),
    ...totals(receipts.map(row => row.details)),
  };
}

/** Oldest invoice first. */
export const byInvoiceDate = (a: PurchaseReceipt, b: PurchaseReceipt) => a.details.date.localeCompare(b.details.date) || a.created_at.localeCompare(b.created_at);
