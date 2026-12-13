"use client";

import { useState } from "react";
import { Banner } from "@/components/shared/Banner";
import { FormField } from "@/components/shared/FormField";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { reviewOrderDelete, withdrawOrderDelete } from "@/features/orders/review";
import { formatDateTime } from "@/lib/format";
import type { Order } from "@/lib/supabase/types";

/** A branch's request to delete a prepared order: the kitchen answers it, the branch can take it back. */
export function DeleteRequestPanel({ order, canReview, onDeleted, onChanged }: {
  order: Order; canReview: boolean; onDeleted: () => void; onChanged: () => Promise<void>;
}) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(action: () => Promise<void>, done: () => Promise<void> | void) {
    setBusy(true); setError(null);
    try { await action(); await done(); }
    catch (error) { setError(error instanceof Error ? error.message : "Unable to update this request."); }
    finally { setBusy(false); }
  }
  if (order.delete_request_status === "REJECTED") return canReview || order.status === "COMPLETED" || order.status === "CANCELLED" ? null : <Banner tone="warn">
    <p className="font-medium">The central kitchen kept this order.</p>{order.delete_review_note && <p>Note: {order.delete_review_note}</p>}
  </Banner>;
  if (order.delete_request_status !== "PENDING") return null;
  return <Card>
    <CardHeader><CardTitle className="text-base">{canReview ? "The branch asked to delete this order" : "Delete request sent"}</CardTitle></CardHeader>
    <CardContent className="space-y-3 text-sm">
      {order.delete_request_reason && <p><span className="font-medium">Reason:</span> {order.delete_request_reason}</p>}
      {order.delete_requested_at && <p className="text-xs text-muted-foreground">Requested {formatDateTime(order.delete_requested_at)}</p>}
      {canReview ? <>
        <p className="text-muted-foreground">{order.status === "READY" ? "Approving removes the order and puts its items back into central stock." : "Approving removes the order. Central stock doesn’t change, because nothing has been deducted yet."}</p>
        <FormField label="Note for the branch" htmlFor="delete-review-note"><Input id="delete-review-note" value={note} maxLength={1000} disabled={busy} onChange={(event) => setNote(event.target.value)} placeholder="Shown if you keep the order" /></FormField>
        {error && <Banner tone="danger">{error}</Banner>}
        <div className="flex flex-wrap gap-2">
          <Button variant="destructive" className="min-h-11" disabled={busy} onClick={() => run(() => reviewOrderDelete(order.id, true, note), onDeleted)}>Approve and Delete</Button>
          <Button variant="outline" className="min-h-11" disabled={busy} onClick={() => run(() => reviewOrderDelete(order.id, false, note), onChanged)}>Keep Order</Button>
        </div>
      </> : <>
        <p className="text-muted-foreground">The central kitchen has to approve. The order stays as it is until they answer.</p>
        {error && <Banner tone="danger">{error}</Banner>}
        <Button variant="outline" className="min-h-11" disabled={busy} onClick={() => run(() => withdrawOrderDelete(order.id), onChanged)}>Withdraw Request</Button>
      </>}
    </CardContent>
  </Card>;
}
