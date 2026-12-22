"use client";

import { useMemo, useState } from "react";
import { FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Banner } from "@/components/shared/Banner";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { SelectionCheckbox } from "@/components/shared/SelectionCheckbox";
import { ReceiptTotals, receiptMoney } from "@/features/vendor-documents/components/ReceiptTotals";
import { combineReceipts, type CombinedItem } from "@/features/vendor-documents/combine";
import { firstFew, type PurchaseReceipt } from "@/features/vendor-documents/domain";
import { formatDate } from "@/lib/format";

/** The chosen invoices, oldest first, as a single invoice: the invoices in it, their items added up, and the total. Unticking one leaves it out. */
export function CombinedPreviewDialog({ receipts, onClose }: { receipts: PurchaseReceipt[]; onClose: () => void }) {
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(new Set());
  const all = useMemo(() => combineReceipts(receipts), [receipts]);
  const included = useMemo(() => receipts.filter(row => !leftOut.has(row.id)), [receipts, leftOut]);
  const group = useMemo(() => combineReceipts(included), [included]);
  const [first, last] = [receipts[0], receipts[receipts.length - 1]].map(row => formatDate(row.details.date));
  const include = (id: string, included: boolean) => setLeftOut(current => {
    const next = new Set(current);
    if (included) next.delete(id); else next.add(id);
    return next;
  });
  const money = (value: number | null) => receiptMoney(value, all.currency);
  const invoices: Column<PurchaseReceipt>[] = [
    { key: "include", header: "Include", render: row => <SelectionCheckbox label={`Include invoice ${row.details.invoiceNumber || row.file_name}`} checked={!leftOut.has(row.id)} onChange={checked => include(row.id, checked)} /> },
    { key: "number", header: "Invoice #", className: "whitespace-normal break-words", render: row => <><span className="font-medium">{row.details.invoiceNumber || "N/A"}</span>{all.names.length > 1 && <span className="block text-xs text-muted-foreground">{row.details.vendor}</span>}</> },
    { key: "date", header: "Invoice Date", render: row => formatDate(row.details.date) },
    { key: "total", header: "Total", align: "right", render: row => money(row.details.total) },
    { key: "original", header: "Original", render: row => <Button asChild variant="outline" className="min-h-11 lg:min-h-9"><a href={`/api/receipts/${row.id}?original=1`} target="_blank" rel="noopener noreferrer" aria-label={`Open original of ${row.details.invoiceNumber || row.file_name}`}><FileText className="size-4" />Open</a></Button> },
  ];
  const items: Column<CombinedItem>[] = [
    { key: "item", header: "Item", cardSpan: 2, className: "whitespace-normal break-words", render: item => <>{item.description}
      {item.prices.length > 1 && <span className="block text-xs text-muted-foreground">{item.prices.map(({ price, quantity }) => `${quantity ?? "N/A"} ${price === null ? "with no price" : `at ${money(price)}`}`).join(", ")}</span>}
      {item.apart && <span className="block text-xs text-muted-foreground">{item.prices.some(({ price }) => price) ? "Listed separately: the prices are very different. It may be a case and a single." : "Listed separately: no price on the invoice."}</span>}</> },
    { key: "quantity", header: "Quantity", align: "right", render: item => item.quantity ?? "N/A" },
    { key: "price", header: "Unit Price", align: "right", render: item => {
      const known = item.prices.flatMap(({ price }) => price ?? []);
      return known.length > 1 ? `${money(known[0])} – ${money(known[known.length - 1])}` : money(known[0] ?? null);
    } },
    { key: "amount", header: "Amount", align: "right", render: item => money(item.amount) },
  ];
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain sm:max-w-3xl">
      <DialogHeader><DialogTitle className="break-words pr-6">{all.names[0]}</DialogTitle><DialogDescription>{included.length} {included.length === 1 ? "invoice" : "invoices"} combined · {first === last ? first : `${first} – ${last}`}</DialogDescription></DialogHeader>
      <p className="text-lg font-semibold tabular-nums" aria-live="polite">Combined total {money(group.total)}</p>
      <div className="min-w-0 space-y-5">
        {all.names.length > 1 && <p className="break-words text-sm text-muted-foreground">Vendor names included: {all.names.join(", ")}</p>}
        {group.repeatedNumbers.length > 0 && <Banner tone="warn">Invoice # {group.repeatedNumbers.join(", ")} appears more than once. Check that it was not uploaded twice.</Banner>}
        {group.wrongItems.length > 0 && <Banner tone="warn">Quantity × unit price does not match the amount. Check the original: {firstFew(group.wrongItems.map(({ invoice, item }) => `${item} (invoice ${invoice})`), "; ")}.</Banner>}
        <section aria-label="Invoices" className="space-y-2"><h3 className="text-sm font-bold">Invoices ({included.length}{leftOut.size > 0 && ` of ${receipts.length}`})</h3><DataTable data={receipts} columns={invoices} rowKey={row => row.id} rowClassName={row => leftOut.has(row.id) ? "text-muted-foreground opacity-60" : undefined} /></section>
        {included.length === 0 ? <p className="text-sm text-muted-foreground">Tick at least one invoice to see the total.</p> : <><section aria-label="Items" className="space-y-2"><h3 className="text-sm font-bold">Items added together</h3>
          {group.withoutItems > 0 && <p className="text-sm text-muted-foreground">{group.withoutItems === 1 ? "1 invoice has" : `${group.withoutItems} invoices have`} no items entered, so only the total is counted.</p>}
          {group.items.length > 0 && <DataTable data={group.items} columns={items} rowKey={item => item.key} />}
        </section>
        <ReceiptTotals subtotal={group.subtotal} tax={group.tax} total={group.total} currency={all.currency} /></>}
      </div>
    </DialogContent>
  </Dialog>;
}
