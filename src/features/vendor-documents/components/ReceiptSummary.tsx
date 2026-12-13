import { FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDate, formatMoney } from "@/lib/format";
import type { PurchaseReceipt } from "@/features/vendor-documents/domain";

export const receiptMoney = (value: number | null, currency: string) => value === null ? "N/A" : currency === "CAD" ? formatMoney(value) : `${currency} ${value.toFixed(2)}`;

/** Read-only details of a vendor invoice, opened inside the list. Changes are made with Edit. */
export function ReceiptSummary({ receipt }: { receipt: PurchaseReceipt }) {
  const { details } = receipt;
  const money = (value: number | null) => receiptMoney(value, details.currency);
  const facts = [["Vendor", details.vendor || "Not entered"], ["Invoice #", details.invoiceNumber || "N/A"], ["Invoice date", details.date ? formatDate(details.date) : "Not entered"], ["File", receipt.file_name]];
  return <div id={`receipt-summary-${receipt.id}`} role="region" aria-label={`Summary of ${details.vendor || receipt.file_name}`} className="min-w-0 space-y-4 text-sm whitespace-normal">
    <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">{facts.map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="break-words font-medium">{value}</dd></div>)}</dl>
    {details.items.length ? <ul aria-label="Items" className="divide-y rounded-xl border bg-surface">{details.items.map((item, index) => <li key={index} className="flex items-start justify-between gap-3 px-3 py-2">
      <div className="min-w-0"><p className="break-words">{item.description || "Item"}</p>{(item.quantity !== null || item.unitPrice !== null) && <p className="text-xs text-muted-foreground">{[item.quantity !== null && `Qty ${item.quantity}`, item.unitPrice !== null && `${money(item.unitPrice)} each`].filter(Boolean).join(" · ")}</p>}</div>
      <span className="shrink-0 tabular-nums">{money(item.amount)}</span>
    </li>)}</ul> : <p className="text-muted-foreground">No items entered yet. Choose Edit to add or scan them.</p>}
    <div className="flex flex-wrap items-end justify-between gap-4">
      <Button asChild variant="outline" className="min-h-11 lg:min-h-9"><a href={`/api/receipts/${receipt.id}?original=1`} target="_blank" rel="noopener noreferrer"><FileText className="size-4" />Open original</a></Button>
      <dl className="ml-auto w-full max-w-60 space-y-1">{([["Subtotal", details.subtotal], ["Tax", details.tax], ["Total", details.total]] as const).map(([label, value]) => <div key={label} className={`flex justify-between gap-4 ${label === "Total" ? "border-t pt-1 font-semibold" : ""}`}><dt>{label}</dt><dd className="tabular-nums">{money(value)}</dd></div>)}</dl>
    </div>
  </div>;
}
