"use client";

import { useCallback, useMemo, useState } from "react";
import { Eye } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Banner } from "@/components/shared/Banner";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { DateRangeFilter, type DateRange } from "@/components/shared/DateRangeFilter";
import { EmptyState } from "@/components/shared/EmptyState";
import { SelectionCheckbox } from "@/components/shared/SelectionCheckbox";
import { FilterBar } from "@/components/shared/FilterBar";
import { receiptMoney } from "@/features/vendor-documents/components/ReceiptTotals";
import { VendorPreviewDialog } from "@/features/vendor-documents/components/VendorPreviewDialog";
import { combineByVendor, receiptsOf, type VendorGroup } from "@/features/vendor-documents/by-vendor";
import type { PurchaseReceipt } from "@/features/vendor-documents/domain";
import { businessDateKey } from "@/lib/date-range";
import { formatDate } from "@/lib/format";
import { useAsyncData } from "@/lib/useAsyncData";
import { receiptApi } from "../api";

/** This month so far, in the business's time zone. */
function thisMonth(): DateRange {
  const today = businessDateKey(new Date());
  return { start: `${today.slice(0, 8)}01`, end: today };
}

/** Completed vendor invoices between two invoice dates, one row per vendor. It only reads: the invoices are not changed. */
export function VendorCombinedView() {
  const [dates, setDates] = useState<DateRange>(thisMonth);
  const [selected, setSelected] = useState<string[]>([]);
  const [preview, setPreview] = useState<PurchaseReceipt[] | null>(null);
  const ready = !!dates.start && !!dates.end;
  const load = useCallback(async (signal: AbortSignal) => {
    const { rows } = await receiptApi(`/api/receipts/period?${new URLSearchParams({ from: dates.start, to: dates.end })}`, { signal }) as { rows: PurchaseReceipt[] };
    return { dates, rows };
  }, [dates]);
  const { data, error, refresh } = useAsyncData(load, { enabled: ready, refreshOnFocus: false });
  // Never show one period's totals under another period's dates.
  const current = data?.dates === dates ? data : null;
  const combined = useMemo(() => current && combineByVendor(current.rows), [current]);
  const period = ready ? `${formatDate(dates.start)} – ${formatDate(dates.end)}` : "";
  const chosen = combined?.groups.filter(group => selected.includes(group.key)) ?? [];
  const changeDates = (next: DateRange) => { setDates(next); setSelected([]); };
  const select = (group: VendorGroup, checked: boolean) => setSelected(current => checked ? [...current, group.key] : current.filter(key => key !== group.key));
  const label = (group: VendorGroup) => group.currency === "CAD" ? group.vendor : `${group.vendor} in ${group.currency}`;
  const columns: Column<VendorGroup>[] = [
    // Amounts in different currencies cannot be added together.
    { key: "select", header: "Select", render: group => <SelectionCheckbox label={`Select ${label(group)}`} checked={selected.includes(group.key)} disabled={chosen.length > 0 && chosen[0].currency !== group.currency} onChange={checked => select(group, checked)} /> },
    { key: "vendor", header: "Vendor", cardSpan: 2, className: "whitespace-normal break-words", render: group => <><span className="font-medium">{group.vendor}</span>{group.otherNames.length > 0 && <span className="block text-xs text-muted-foreground">Also {group.otherNames.join(", ")}</span>}</> },
    { key: "count", header: "Invoices", align: "right", render: group => group.receipts.length },
    { key: "subtotal", header: "Subtotal", align: "right", render: group => receiptMoney(group.subtotal, group.currency) },
    { key: "tax", header: "Tax", align: "right", render: group => receiptMoney(group.tax, group.currency) },
    { key: "total", header: "Total", align: "right", render: group => <span className="font-medium">{receiptMoney(group.total, group.currency)}</span> },
    { key: "preview", header: "Preview", cardSpan: 2, render: group => <Button variant="outline" className="min-h-11 lg:min-h-9" aria-label={`Preview ${label(group)}`} onClick={event => { event.stopPropagation(); setPreview(group.receipts); }}><Eye className="size-4" />Preview</Button> },
  ];
  return <div className="min-w-0 space-y-4">
    <FilterBar><DateRangeFilter id="vendor-period" labels={{ start: "From Date", end: "To Date" }} value={dates} onChange={changeDates} /></FilterBar>
    {!ready ? <EmptyState title="Choose a From Date and a To Date" body="Invoices dated from the first day to the last day are combined by vendor." />
      : error ? <div className="space-y-3"><Banner tone="danger">{error}</Banner><Button variant="outline" className="min-h-11 lg:min-h-9" onClick={() => void refresh()}>Try again</Button></div>
      : <section aria-label="Invoices combined by vendor" aria-busy={!combined} className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm"><span className="text-muted-foreground">{period}</span>{combined?.totals.map(row => <span key={row.currency} className="font-semibold">Total {receiptMoney(row.total, row.currency)}</span>)}</div>
        {!!combined?.drafts && <Banner tone="info">{combined.drafts === 1 ? "1 draft in these dates is" : `${combined.drafts} drafts in these dates are`} not included. Complete {combined.drafts === 1 ? "it" : "them"} first to count {combined.drafts === 1 ? "it" : "them"}.</Banner>}
        {!!combined && combined.groups.length > 1 && <p className="text-sm text-muted-foreground">If a supplier is listed under more than one name, select each name to combine them.</p>}
        <DataTable tableClassName="[&_th]:px-2 [&_td]:px-2" data={combined?.groups ?? null} loading={!combined} columns={columns} rowKey={group => group.key} rowClassName={group => selected.includes(group.key) ? "bg-accent/40" : undefined} onRowClick={group => setPreview(group.receipts)} showRowAction={false} emptyTitle="No completed invoices in these dates" emptyBody="Try different dates." />
        {chosen.length > 0 && <div role="group" aria-label="Selected vendors" className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-2 rounded-2xl border bg-background p-3 shadow-md">
          <span role="status" className="text-sm">{chosen.length} {chosen.length === 1 ? "vendor" : "vendors"} selected</span>
          <div className="flex flex-wrap gap-2"><Button variant="outline" className="min-h-11 lg:min-h-9" onClick={() => setSelected([])}>Clear Selection</Button><Button className="min-h-11 lg:min-h-9" onClick={() => setPreview(receiptsOf(chosen))}>Preview Combined</Button></div>
        </div>}
      </section>}
    {preview && <VendorPreviewDialog receipts={preview} period={period} onClose={() => setPreview(null)} />}
  </div>;
}
