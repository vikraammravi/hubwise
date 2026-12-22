export type ReceiptItem = { description: string; quantity: number | null; unitPrice: number | null; amount: number | null };
export type ReceiptDetails = {
  vendor: string; invoiceNumber: string; date: string; currency: string;
  subtotal: number | null; tax: number | null; total: number | null; items: ReceiptItem[];
};
export type PurchaseReceipt = {
  id: string; file_name: string; category: string; status: "DRAFT" | "SAVED";
  details: ReceiptDetails; warnings: string[]; scan_status: string; created_at: string;
};
export const expenseCategories = ["Supplier Invoice", "Miscellaneous"];
export function roundReceiptAmount(value: number): number {
  const magnitude = Math.abs(value);
  return Math.sign(value) * Math.round((magnitude + Number.EPSILON * Math.max(1, magnitude)) * 100) / 100;
}
export function emptyReceipt(): ReceiptDetails {
  return { vendor: "", invoiceNumber: "", date: "", currency: "CAD", subtotal: null, tax: null, total: null, items: [] };
}
/** Scanned values are untrusted: only well-formed fields are kept, everything else is left for staff. */
const scannedText = (value: unknown, max = 300) => typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
function scannedAmount(value: unknown): number | null {
  // Commas only as thousands separators: "1,234.50" is read, "12,50" (a decimal comma) is left for staff.
  const text = typeof value === "string" ? value.trim() : "";
  const number = text && /^-?(\d{1,3}(,\d{3})+|\d*)(\.\d+)?$/.test(text) && /\d/.test(text) ? Number(text.replace(/,/g, "")) : value;
  return typeof number === "number" && Number.isFinite(number) && Math.abs(number) <= 10000000 ? roundReceiptAmount(number) : null;
}
function scannedDate(value: unknown) {
  const date = scannedText(value);
  return realDate(date) ? date : "";
}
/** Turns a LlamaIndex extraction (the fields in RECEIPT_SCHEMA) into receipt details for staff to check. */
export function extractReceipt(result: unknown): { details: ReceiptDetails; warnings: string[] } {
  const fields = (result && typeof result === "object" && !Array.isArray(result) ? result : {}) as Record<string, unknown>;
  const currency = scannedText(fields.currency).toUpperCase();
  const rawItems = Array.isArray(fields.items) ? fields.items.slice(0, 300) : [];
  const details: ReceiptDetails = {
    vendor: scannedText(fields.vendor), invoiceNumber: scannedText(fields.invoiceNumber), date: scannedDate(fields.date),
    currency: /^[A-Z]{3}$/.test(currency) ? currency : "CAD",
    subtotal: scannedAmount(fields.subtotal), tax: scannedAmount(fields.tax), total: scannedAmount(fields.total),
    items: rawItems.filter(item => item && typeof item === "object").map(item => {
      const row = item as Record<string, unknown>;
      return { description: scannedText(row.description, 1000), quantity: scannedAmount(row.quantity), unitPrice: scannedAmount(row.unitPrice), amount: scannedAmount(row.amount) };
    }).filter(item => item.description || item.amount !== null),
  };
  const warnings: string[] = [];
  if (fields.date && !details.date) warnings.push("Check the date: the scanned date could not be read.");
  if (Array.isArray(fields.items) && fields.items.length > 300) warnings.push("Only the first 300 items were kept. Check the original for the rest.");
  warnings.push("Only the first two pages are scanned. Check the original for additional pages.");
  return { details, warnings };
}
/** A YYYY-MM-DD date that exists on the calendar (Date.parse alone accepts 2026-02-30). */
export function realDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
/** The first few, then how many more, so a long warning stays readable. */
export const firstFew = (names: string[], separator = ", ") => names.slice(0, 5).join(separator) + (names.length > 5 ? ` and ${names.length - 5} more` : "");
/** Quantity times unit price is the amount, allowing for a unit price that was rounded to the cent. Unknown numbers are not judged. */
export function itemAddsUp({ quantity, unitPrice, amount }: ReceiptDetails["items"][number]): boolean {
  if (quantity === null || unitPrice === null || amount === null) return true;
  return Math.abs(quantity * unitPrice - amount) <= 0.02 + Math.abs(quantity) * 0.005;
}
export function receiptWarnings(details: ReceiptDetails): string[] {
  const warnings: string[] = [];
  if (!details.vendor.trim()) warnings.push("Enter the vendor.");
  if (!realDate(details.date)) warnings.push("Enter the invoice date.");
  if (details.total === null) warnings.push("Enter the invoice total.");
  if (details.subtotal !== null && details.tax !== null && details.total !== null && Math.abs(details.subtotal + details.tax - details.total) > 0.02) warnings.push("Subtotal plus tax does not match the total. Check discounts, tips and other charges.");
  if (details.items.length && details.subtotal !== null) {
    if (details.items.some(item => item.amount === null)) warnings.push("Some item amounts are missing. Check all items against the original.");
    else if (Math.abs(details.items.reduce((sum, item) => sum + (item.amount ?? 0), 0) - details.subtotal) > 0.02) warnings.push("Item amounts do not match the subtotal. Check missing items and discounts.");
  }
  const wrong = details.items.flatMap((item, index) => itemAddsUp(item) ? [] : [`Item ${index + 1}`]);
  if (wrong.length) warnings.push(`Quantity × unit price does not match the amount: ${firstFew(wrong)}. Check against the original.`);
  return warnings;
}
export function validReceiptDetails(value: unknown): value is ReceiptDetails {
  if (!value || typeof value !== "object") return false;
  const d = value as ReceiptDetails;
  const amount = (n: unknown) => n === null || (typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= 10000000);
  return [d.vendor, d.invoiceNumber, d.date, d.currency].every(s => typeof s === "string" && s.length <= 300)
    && /^[A-Z]{3}$/.test(d.currency) && [d.subtotal, d.tax, d.total].every(amount)
    && Array.isArray(d.items) && d.items.length <= 300 && d.items.every(i => i && typeof i.description === "string" && i.description.length <= 1000 && [i.quantity, i.unitPrice, i.amount].every(amount));
}

// SAVED remains the persisted value; Completed is its user-facing label.
export function receiptFilters(params: URLSearchParams) {
  const category = params.get("category") || "";
  const status = params.get("status") || "";
  if (category && !expenseCategories.includes(category)) throw new Error("Invalid invoice category.");
  if (status && status !== "DRAFT" && status !== "SAVED") throw new Error("Invalid invoice status.");
  // Exclude PostgREST filter delimiters and wildcard operators from user input.
  const search = (params.get("search") || "").slice(0, 100).replace(/[^\p{L}\p{N}\s.@/#-]/gu, " ").trim();
  const from = params.get("from") || "";
  const to = params.get("to") || "";
  if ((from && !realDate(from)) || (to && !realDate(to)) || (from && to && from > to)) throw new Error("Choose a From Date on or before the To Date.");
  return { category, status, search, from, to };
}
