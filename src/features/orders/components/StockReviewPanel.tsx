"use client";

import { useState } from "react";
import { Banner } from "@/components/shared/Banner";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { FormDialog } from "@/components/shared/FormDialog";
import { FormField } from "@/components/shared/FormField";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { centralStock, linesAboveStock, reviewOrderStock, type ReviewLine } from "@/features/orders/review";
import { updateOrderStatus } from "@/features/orders/admin-data";
import type { Order } from "@/lib/supabase/types";

/**
 * An order above central stock. Nothing waits for an answer: the kitchen can mark it Ready as it is, or say how much
 * it will send instead. The branch is told it may receive less, then the kitchen's answer if there is one.
 */
export function StockReviewPanel({ order, lines, canReview, onReviewed }: {
  order: Order; lines: ReviewLine[]; canReview: boolean; onReviewed: () => Promise<void>;
}) {
  const open = order.status === "SUBMITTED" || order.status === "PREPARING";
  const pending = order.stock_review_status === "PENDING";
  const above = linesAboveStock(lines);
  if (canReview) {
    if (!open || !above.length) return null;
    return <Banner tone="warn">
      <p className="font-medium">This order is above central stock.</p>
      {above.map((line) => <p key={line.id}>{line.catalog_items?.name ?? "Item"}: {line.fulfilled_quantity} ordered, {centralStock(line)} in stock</p>)}
      <p>If you have the items, mark it Ready as usual and central stock goes to 0. To send less, change the quantities first.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <StockReviewDialog key={order.updated_at} order={order} lines={lines} above={above} onReviewed={onReviewed} />
        <ConfirmDialog trigger={<Button variant="outline" className="min-h-11 text-destructive">Reject Order</Button>} title={`Reject order #${order.order_number}?`} cancelLabel="Keep Order" confirmLabel="Reject Order"
          description="Nothing on it will be supplied. The branch sees the order as Cancelled, and central stock doesn’t change." onConfirm={async () => { await updateOrderStatus(order.id, "CANCELLED"); await onReviewed(); }} />
      </div>
    </Banner>;
  }
  if (pending && open) return <Banner tone="warn">
    <p className="font-medium">You ordered more than central stock shows.</p>
    <p>The central kitchen may send less than you ordered.</p>
  </Banner>;
  if (order.stock_review_status !== "APPROVED" || order.status === "COMPLETED" || order.status === "CANCELLED") return null;
  const reduced = lines.filter((line) => line.fulfilled_quantity < line.quantity);
  return <Banner tone={reduced.length ? "warn" : "success"}>
    <p className="font-medium">{reduced.length ? "The central kitchen can supply part of this order." : "The central kitchen confirmed your full order."}</p>
    {reduced.map((line) => <p key={line.id}>{line.catalog_items?.name ?? "Item"}: {line.fulfilled_quantity} of {line.quantity}</p>)}
    {order.stock_review_note && <p>Note: {order.stock_review_note}</p>}
  </Banner>;
}

function StockReviewDialog({ order, lines, above, onReviewed }: { order: Order; lines: ReviewLine[]; above: ReviewLine[]; onReviewed: () => Promise<void> }) {
  const [approved, setApproved] = useState<Record<string, string>>(() => Object.fromEntries(above.map((line) => [line.id, String(line.fulfilled_quantity)])));
  const [note, setNote] = useState("");
  const others = lines.length - above.length;
  const set = (line: ReviewLine, value: number | string) => setApproved((current) => ({ ...current, [line.id]: String(value) }));
  // Stock can change while this is open, which may add an item.
  const entered = (line: ReviewLine) => approved[line.id] ?? String(line.fulfilled_quantity);
  async function save() {
    const quantities: Record<string, number> = {};
    for (const line of above) {
      const value = entered(line);
      if (!/^\d+$/.test(value) || Number(value) > line.quantity) throw new Error(`Enter 0 to ${line.quantity} for ${line.catalog_items?.name ?? "this item"}.`);
      quantities[line.id] = Number(value);
    }
    if (lines.every((line) => (quantities[line.id] ?? line.fulfilled_quantity) === 0)) throw new Error("Approve at least one item, or close this and choose Reject Order.");
    try { await reviewOrderStock(order, lines, quantities, note); }
    catch (error) {
      if (error instanceof Error && error.message.startsWith("Central stock changed")) await onReviewed(); // Shows the new numbers here.
      throw error;
    }
    await onReviewed();
  }
  return <FormDialog size="lg" trigger={<Button className="min-h-11">Change Quantities</Button>} title={`Change quantities for order #${order.order_number}`} submitLabel="Save Quantities"
    description="Enter how much you can supply. Central stock is updated to match, so you don’t need to change it separately." onSubmit={save}>
    {above.map((line) => <div key={line.id} className="space-y-2 rounded-xl border p-3">
      <div><p className="font-medium">{line.catalog_items?.name ?? "Item"}</p><p className="text-xs text-muted-foreground">Ordered {line.quantity} {line.catalog_items?.unit_type} · Central stock {centralStock(line)}</p></div>
      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label={`Approved quantity for ${line.catalog_items?.name ?? "item"}`} type="number" inputMode="numeric" min={0} max={line.quantity} step={1} value={entered(line)} onChange={(event) => set(line, event.target.value)} className="h-11 w-24 text-right" />
        <Button type="button" variant="outline" className="min-h-11" onClick={() => set(line, line.quantity)}>Approve all {line.quantity}</Button>
        <Button type="button" variant="outline" className="min-h-11" onClick={() => set(line, Math.min(line.quantity, centralStock(line)))}>Stock only ({Math.min(line.quantity, centralStock(line))})</Button>
      </div>
    </div>)}
    {others > 0 && <p className="text-sm text-muted-foreground">{others === 1 ? "1 other item is" : `${others} other items are`} within stock and won’t change.</p>}
    <FormField label="Note for the branch" htmlFor="stock-review-note"><Input id="stock-review-note" value={note} maxLength={1000} onChange={(event) => setNote(event.target.value)} placeholder="Optional" /></FormField>
  </FormDialog>;
}
