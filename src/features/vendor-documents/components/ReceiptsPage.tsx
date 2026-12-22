"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useAsyncData } from "@/lib/useAsyncData";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/shared/FormField";
import { FormSelect } from "@/components/shared/FormSelect";
import { FilterBar } from "@/components/shared/FilterBar";
import { ALL_DATES, DateRangeFilter, type DateRange } from "@/components/shared/DateRangeFilter";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { PageHeader } from "@/components/shared/PageHeader";
import { Pagination } from "@/components/shared/Pagination";
import { ReceiptReview } from "@/features/vendor-documents/components/ReceiptReview";
import { ReceiptList } from "@/features/vendor-documents/components/ReceiptList";
import { CombinedPreviewDialog } from "@/features/vendor-documents/components/CombinedPreviewDialog";
import { SelectionBar, SelectionHint } from "@/features/vendor-documents/components/SelectionBar";
import { receiptMoney } from "@/features/vendor-documents/components/ReceiptTotals";
import { combineReceipts } from "@/features/vendor-documents/combine";
import { useReceiptSelection } from "@/features/vendor-documents/useReceiptSelection";
import { ReceiptUploadDialog } from "@/features/vendor-documents/components/ReceiptUploadDialog";
import { expenseCategories, receiptFilters, type PurchaseReceipt, type ReceiptDetails } from "@/features/vendor-documents/domain";

import { receiptApi as api } from "../api";
export default function ReceiptsPage() {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState("");
  const [dates, setDates] = useState<DateRange>(ALL_DATES);
  const debouncedSearch = useDebouncedValue(search);
  const [page, setPage] = useState(0);
  const [receipt, setReceipt] = useState<PurchaseReceipt | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const filters = useMemo(() => new URLSearchParams({ search: debouncedSearch, category, status, from: dates.start, to: dates.end }).toString(), [debouncedSearch, category, status, dates]);
  const listUrl = `/api/receipts?page=${page}&${filters}`;
  // Invoices can be ticked and previewed together only while the list is searched.
  const searched = !!receiptFilters(new URLSearchParams({ search: debouncedSearch })).search;
  const selection = useReceiptSelection(filters);
  const [previewing, setPreviewing] = useState(false);
  const loadList = useCallback((signal: AbortSignal) => api(listUrl, { signal }) as Promise<{ rows: PurchaseReceipt[]; count: number }>, [listUrl]);
  const list = useAsyncData(loadList, { refreshOnFocus: false });
  const rows = list.data?.rows ?? [];
  const count = list.data?.count ?? 0;
  const loading = list.loading;
  const refresh = list.refresh;
  const pageError = error || list.error;
  const receiptId = receipt?.id;
  const scanStatus = receipt?.scan_status;
  useEffect(() => {
    if (!receiptId || scanStatus !== "RUNNING") return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const data = await api(`/api/receipts/${receiptId}`);
        if (cancelled) return;
        if (data.receipt.scan_status !== "RUNNING") { setReceipt(data.receipt); setRevision(r => r + 1); setNotice(data.receipt.scan_status === "SUCCEEDED" ? "Scan complete. Review the original before saving." : "Scan failed. You can retry or enter details manually."); return; }
      } catch (e) { if (!cancelled) setError(e instanceof Error ? e.message : "Unable to check scan."); }
      if (!cancelled) timer = setTimeout(poll, 5000);
    };
    timer = setTimeout(poll, 5000);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [receiptId, scanStatus]);
  async function run(action: () => Promise<void>) { setBusy(true); setError(""); setNotice(""); try { await action(); } catch (e) { setError(e instanceof Error ? e.message : "Unable to complete action."); } finally { setBusy(false); } }
  async function upload(files: File[], model: string) {
    const form = new FormData(); files.forEach(file => form.append("file", file)); form.set("model", model);
    const data = await api("/api/receipts", { method: "POST", body: form });
    setError("");
    selection.clear();
    setNotice(data.restored ? "Previously deleted invoice restored. Scan usage is unchanged." : data.duplicate ? "This file already exists in the invoice list." : "Invoice uploaded as a draft. Open Edit to scan and review it.");
    if (page === 0 && !debouncedSearch && !category && !status && !dates.start && !dates.end) {
      if (!rows.some(row => row.id === data.receipt.id)) {
        list.mutate(current => ({ rows: [data.receipt, ...(current?.rows ?? [])].slice(0, 25), count: (current?.count ?? 0) + 1 }));
      }
    }
    if (page !== 0) setPage(0);
    else void refresh();
  }
  async function remove(row: PurchaseReceipt) {
    await api(`/api/receipts/${row.id}`, { method: "DELETE" });
    selection.clear();
    setNotice("Vendor invoice removed from the list.");
    if (rows.length === 1 && page > 0) setPage(page - 1); else await refresh();
  }
  async function save(details: ReceiptDetails, category: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/api/receipts/${receipt!.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ details, category, reviewed: true }) });
      selection.clear();
      setReceipt(null);
      setNotice("Vendor invoice completed successfully. Inventory has not changed.");
      await refresh();
    } finally { setBusy(false); }
  }
  async function scan() {
    setError("");
    try { await api(`/api/receipts/${receipt!.id}`, { method: "POST" }); selection.clear(); setReceipt(r => r ? { ...r, scan_status: "RUNNING" } : r); }
    catch (e) { throw e; }
  }
  const combining = searched && count > 0;
  return <div className="mx-auto flex min-w-0 max-w-[1400px] flex-col gap-5">
    <PageHeader title="Vendor Invoices" subtitle="10 AI scans per user per day · shared monthly limit · 4 MB per file." actions={!receipt && <ReceiptUploadDialog onUpload={upload} />} />
    {pageError && <p role="alert" className="rounded-lg border border-destructive/30 p-3 text-sm text-destructive">{pageError}</p>}
    {notice && <p role="status" className="rounded-lg border p-3 text-sm">{notice}</p>}
    {receipt ? <ReceiptReview key={`${receipt.id}-${revision}`} receipt={receipt} busy={busy} onSave={save} onScan={scan} onClose={() => { setReceipt(null); void refresh(); }} /> : <>
      {/* On phones the bar and the filters stay at the top together; on desktop only the bar does. */}
      <div className={combining ? "sticky top-14 z-20 bg-background pt-2 lg:contents" : "contents"}>
      {combining ? <SelectionBar count={selection.receipts.length} total={receiptMoney(combineReceipts(selection.receipts).total, selection.receipts[0]?.details.currency ?? "CAD")} note={selection.leftOut} disabled={busy || loading} selecting={selection.selecting}
        onSelectAll={() => void run(selection.selectAll)} onClear={selection.clear} onPreview={() => setPreviewing(true)} /> : <SelectionHint />}
      <FilterBar columns={3} className="xl:grid-cols-[minmax(0,1fr)_repeat(4,minmax(0,170px))]">
        <FormField label="Search invoices" htmlFor="receipt-search"><Input id="receipt-search" type="search" placeholder="Vendor or invoice number" value={search} onChange={e => { setSearch(e.target.value); setPage(0); }} /></FormField>
        <DateRangeFilter id="receipt-date" labels={{ start: "From Date", end: "To Date" }} value={dates} onChange={value => { setDates(value); setPage(0); }} />
        <FormField label="Category" htmlFor="receipt-category-filter"><FormSelect id="receipt-category-filter" value={category} onChange={value => { setCategory(value); setPage(0); }} options={[{ value: "", label: "All categories" }, ...expenseCategories.map(value => ({ value, label: value }))]} /></FormField>
        <FormField label="Status" htmlFor="receipt-status-filter"><FormSelect id="receipt-status-filter" value={status} onChange={value => { setStatus(value); setPage(0); }} options={[{ value: "", label: "All statuses" }, { value: "DRAFT", label: "Draft" }, { value: "SAVED", label: "Completed" }]} /></FormField>
      </FilterBar>
      </div>
      <ReceiptList rows={rows} loading={loading} busy={busy || loading} selection={searched ? selection : undefined} onEdit={row => { void run(async () => { const data = await api(`/api/receipts/${row.id}`); setReceipt(data.receipt); setRevision(r => r + 1); }); }} onDelete={remove} />
      {(!loading || rows.length > 0) && <Pagination page={page} pageSize={25} count={count} busy={busy || loading} onChange={value => { setPage(value); }} />}
      {previewing && selection.receipts.length > 0 && <CombinedPreviewDialog receipts={selection.receipts} onClose={() => setPreviewing(false)} />}
    </>}
  </div>;
}
