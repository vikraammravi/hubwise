"use client";

import { LoadingState, Spinner } from "@/components/shared/Spinner";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { ReceiptSummary } from "@/features/vendor-documents/components/ReceiptSummary";
import { receiptMoney } from "@/features/vendor-documents/components/ReceiptTotals";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { SelectionCheckbox } from "@/components/shared/SelectionCheckbox";
import { Button } from "@/components/ui/button";
import { RowActions } from "@/components/shared/RowActions";
import { formatDate } from "@/lib/format";
import type { PurchaseReceipt } from "@/features/vendor-documents/domain";

export type ReceiptSelection = { receipts: PurchaseReceipt[]; canSelect: (row: PurchaseReceipt) => boolean; toggle: (row: PurchaseReceipt, checked: boolean) => void };

export function ReceiptList({ rows, loading, busy, selection, onEdit, onDelete }: {
  rows: PurchaseReceipt[]; loading: boolean; busy: boolean;
  /** Given only while invoices can be ticked for a combined preview. */
  selection?: ReceiptSelection;
  onEdit: (receipt: PurchaseReceipt) => void;
  onDelete: (receipt: PurchaseReceipt) => Promise<void>;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const toggle = (row: PurchaseReceipt) => setOpenId((current) => current === row.id ? null : row.id);
  const ticked = (row: PurchaseReceipt) => !!selection?.receipts.some(item => item.id === row.id);
  const columns: Column<PurchaseReceipt>[] = [
    ...(selection ? [{ key: "select", className: "w-[6%] px-2", header: "Select", cardSpan: 2 as const, render: (row: PurchaseReceipt) => <SelectionCheckbox label={`Select ${row.details.vendor || row.file_name}, invoice ${row.details.invoiceNumber || "N/A"}${ticked(row) || selection.canSelect(row) ? "" : row.status === "DRAFT" ? " (draft: complete it first)" : ` (${row.details.currency}: a different currency)`}`} checked={ticked(row)} disabled={busy || (!ticked(row) && !selection.canSelect(row))} onChange={checked => selection.toggle(row, checked)} /> }] : []),
    { key: "number", className: `${selection ? "w-[12%]" : "w-[14%]"} whitespace-normal break-words`, header: "Invoice #", render: row => row.details.invoiceNumber || "N/A" },
    { key: "date", className: "w-[11%] whitespace-nowrap", header: "Invoice Date", render: row => row.details.date ? formatDate(row.details.date) : <span className="text-muted-foreground">No date</span> },
    { key: "vendor", className: `${selection ? "w-[14%]" : "w-[16%]"} whitespace-normal break-words`, header: "Vendor", render: row => <span className="font-medium">{row.details.vendor || "Not entered"}</span> },
    { key: "uploaded", className: "w-[11%] whitespace-nowrap", header: "Uploaded", render: row => formatDate(row.created_at) },
    { key: "category", className: "w-[10%] whitespace-normal break-words", header: "Category", render: row => row.category },
    { key: "total", className: "w-[11%] whitespace-nowrap", header: "Total", render: row => receiptMoney(row.details.total, row.details.currency) },
    { key: "status", className: "w-[10%] whitespace-nowrap", header: "Status", render: row => <span className={`inline-flex rounded-full px-2 py-1 text-xs font-medium ${row.status === "SAVED" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>{row.status === "SAVED" ? "Completed" : "Draft"}</span> },
    { key: "actions", className: `${selection ? "w-[15%]" : "w-[17%]"} whitespace-normal break-words`, header: "Actions", cardSpan: 2, render: row => <fieldset disabled={busy} className="min-w-0"><RowActions extraActions={<Button variant="outline" className="min-h-11 lg:size-9 lg:min-h-9 lg:p-0" title={openId === row.id ? "Hide summary" : "Show summary"} aria-label={openId === row.id ? "Hide summary" : "Show summary"} aria-expanded={openId === row.id} aria-controls={openId === row.id ? `receipt-summary-${row.id}` : undefined} onClick={() => toggle(row)}><ChevronDown className={cn("size-4 transition-transform", openId === row.id && "rotate-180")} /><span className="lg:hidden">Summary</span></Button>} onEdit={() => onEdit(row)} onDelete={row.scan_status === "RUNNING" ? undefined : () => onDelete(row)} deleteTitle="Delete vendor invoice?" deleteDescription="Remove this invoice from the list. Its original and scan-usage history will be retained." /></fieldset> },
  ];
  return <section aria-label="Vendor invoice list" aria-busy={loading} className="min-w-0 space-y-3">
    {loading && (rows.length ? <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner size="sm" />Updating invoices…</div> : <div role="status" className="rounded-2xl border bg-surface"><LoadingState label="Loading invoices…" minHeight="min-h-64" /></div>)}
    {(rows.length > 0 || !loading) && <DataTable tableClassName="w-full table-fixed" wideCompact data={rows} columns={columns} loading={false} rowKey={row => row.id} rowClassName={row => ticked(row) ? "bg-accent/40" : undefined} onRowClick={toggle} showRowAction={false} expandedContent={row => openId === row.id ? <ReceiptSummary receipt={row} /> : null} emptyTitle="No vendor invoices found" emptyBody="Try changing your search or filters, or upload a new invoice." />}
  </section>;
}
