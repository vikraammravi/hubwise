import { formatMoney } from "@/lib/format";

export const receiptMoney = (value: number | null, currency: string) => value === null ? "N/A" : currency === "CAD" ? formatMoney(value) : `${currency} ${value.toFixed(2)}`;

/** Subtotal, tax and total of one vendor invoice, or of several added together. */
export function ReceiptTotals({ subtotal, tax, total, currency }: { subtotal: number | null; tax: number | null; total: number | null; currency: string }) {
  return <dl className="ml-auto w-full max-w-60 space-y-1 text-sm">{([["Subtotal", subtotal], ["Tax", tax], ["Total", total]] as const).map(([label, value]) => <div key={label} className={`flex justify-between gap-4 ${label === "Total" ? "border-t pt-1 font-semibold" : ""}`}><dt>{label}</dt><dd className="tabular-nums">{receiptMoney(value, currency)}</dd></div>)}</dl>;
}
