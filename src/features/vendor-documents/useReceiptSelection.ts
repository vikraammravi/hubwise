"use client";

import { useState } from "react";
import { receiptApi } from "./api";
import { byInvoiceDate } from "./combine";
import type { PurchaseReceipt } from "./domain";

type Selection = { filters: string; receipts: PurchaseReceipt[]; leftOut: string };
const NONE: PurchaseReceipt[] = [];

/**
 * The invoices ticked for a combined preview, kept across the list's pages. A selection belongs to the filters it was
 * made under and counts only while they are showing, so nothing out of sight is ever counted.
 */
export function useReceiptSelection(filters: string) {
  const [selection, setSelection] = useState<Selection | null>(null);
  const [selecting, setSelecting] = useState(false);
  const current = selection?.filters === filters ? selection : null;
  const receipts = current?.receipts ?? NONE;
  const set = (next: PurchaseReceipt[], leftOut = "") => setSelection({ filters, receipts: [...next].sort(byInvoiceDate), leftOut });

  /** Drafts are unchecked, and amounts in different currencies cannot be added together. */
  const canSelect = (row: PurchaseReceipt) => row.status === "SAVED" && (!receipts.length || receipts[0].details.currency === row.details.currency);
  const toggle = (row: PurchaseReceipt, checked: boolean) => set(checked ? [...receipts, row] : receipts.filter(item => item.id !== row.id));

  async function selectAll() {
    setSelecting(true);
    try {
      const { rows } = await receiptApi(`/api/receipts/matching?${filters}`) as { rows: PurchaseReceipt[] };
      const count = (currency: string) => rows.filter(row => row.details.currency === currency).length;
      const currency = receipts[0]?.details.currency ?? [...new Set(rows.map(row => row.details.currency))].sort((a, b) => count(b) - count(a))[0];
      const others = rows.filter(row => row.details.currency !== currency);
      set(rows.filter(row => row.details.currency === currency), !rows.length ? "No completed invoices match." : others.length ? `${others.length} in ${[...new Set(others.map(row => row.details.currency))].join(", ")} not selected: currencies cannot be added together.` : "");
    } finally { setSelecting(false); }
  }
  return { receipts, leftOut: current?.leftOut ?? "", selecting, canSelect, toggle, selectAll, clear: () => setSelection(null) };
}
