"use client";

import { useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { FormDialog } from "@/components/shared/FormDialog";
import { FormField } from "@/components/shared/FormField";
import { Input } from "@/components/ui/input";
import { deletesAtOnce, requestOrderDelete } from "@/features/orders/review";
import { ORDER_STATUS_LABEL } from "@/features/orders/domain";
import type { Order } from "@/lib/supabase/types";

/** Branch: removes a Submitted or Cancelled order, or asks the kitchen to remove one it has prepared. */
export function DeleteOrderDialog({ order, trigger, onDone }: {
  order: Pick<Order, "id" | "order_number" | "status">;
  trigger: ReactNode;
  onDone: (result: "DELETED" | "PENDING") => Promise<void> | void;
}) {
  const [reason, setReason] = useState("");
  // Clicks inside the dialog reach React parents through the portal; they must not open the row behind it.
  if (deletesAtOnce(order)) return <span className="contents" onClick={(event) => event.stopPropagation()}>
    <ConfirmDialog trigger={trigger} title={`Delete order #${order.order_number}?`} description="The order is removed for your branch and the central kitchen. This cannot be undone."
      confirmLabel="Delete Order" cancelLabel="Keep Order" onConfirm={async () => onDone(await requestOrderDelete(order.id, ""))} />
  </span>;
  return <span className="contents" onClick={(event) => event.stopPropagation()}>
    <FormDialog trigger={trigger} title={`Ask to delete order #${order.order_number}?`} submitLabel="Send Request" cancelLabel="Keep Order"
      description={`This order is ${ORDER_STATUS_LABEL[order.status]}, so the central kitchen has to approve. It stays as it is until they answer.`}
      onSubmit={async () => onDone(await requestOrderDelete(order.id, reason))}>
      <FormField label="Reason" htmlFor={`delete-reason-${order.id}`}><Input id={`delete-reason-${order.id}`} value={reason} maxLength={1000} onChange={(event) => setReason(event.target.value)} placeholder="e.g. Ordered twice" /></FormField>
    </FormDialog>
  </span>;
}
