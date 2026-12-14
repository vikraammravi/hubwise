"use client";

import { useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { FormDialog } from "@/components/shared/FormDialog";
import { FormField } from "@/components/shared/FormField";
import { Input } from "@/components/ui/input";
import { deleteOrderAsAdmin, deletesAtOnce, requestOrderDelete } from "@/features/orders/review";
import { ORDER_STATUS_LABEL } from "@/features/orders/domain";
import type { Order } from "@/lib/supabase/types";

/**
 * Branch: removes a Submitted or Cancelled order, or asks the kitchen to remove one it has prepared.
 * Admin (asAdmin): removes the order at once, with an optional reason for the record.
 */
export function DeleteOrderDialog({ order, trigger, asAdmin = false, onDone }: {
  order: Pick<Order, "id" | "order_number" | "status">;
  trigger: ReactNode;
  asAdmin?: boolean;
  onDone: (result: "DELETED" | "PENDING") => Promise<void> | void;
}) {
  const [reason, setReason] = useState("");
  const reasonField = <FormField label="Reason" htmlFor={`delete-reason-${order.id}`}><Input id={`delete-reason-${order.id}`} value={reason} maxLength={1000} onChange={(event) => setReason(event.target.value)} placeholder="e.g. Ordered twice" /></FormField>;
  // Clicks inside the dialog reach React parents through the portal; they must not open the row behind it.
  if (asAdmin) return <span className="contents" onClick={(event) => event.stopPropagation()}>
    <FormDialog trigger={trigger} title={`Delete order #${order.order_number}?`} submitLabel="Delete Order" cancelLabel="Keep Order"
      description={`The order is removed for the branch and the central kitchen. ${order.status === "READY" ? "Its items go back into central stock. " : ""}This cannot be undone.`}
      onSubmit={async () => { await deleteOrderAsAdmin(order.id, reason); await onDone("DELETED"); }}>
      {reasonField}
    </FormDialog>
  </span>;
  if (deletesAtOnce(order)) return <span className="contents" onClick={(event) => event.stopPropagation()}>
    <ConfirmDialog trigger={trigger} title={`Delete order #${order.order_number}?`} description="The order is removed for your branch and the central kitchen. This cannot be undone."
      confirmLabel="Delete Order" cancelLabel="Keep Order" onConfirm={async () => onDone(await requestOrderDelete(order.id, ""))} />
  </span>;
  return <span className="contents" onClick={(event) => event.stopPropagation()}>
    <FormDialog trigger={trigger} title={`Ask to delete order #${order.order_number}?`} submitLabel="Send Request" cancelLabel="Keep Order"
      description={`This order is ${ORDER_STATUS_LABEL[order.status]}, so the central kitchen has to approve. It stays as it is until they answer.`}
      onSubmit={async () => onDone(await requestOrderDelete(order.id, reason))}>
      {reasonField}
    </FormDialog>
  </span>;
}
