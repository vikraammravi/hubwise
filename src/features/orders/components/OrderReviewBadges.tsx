import { StatusBadge } from "@/components/ui/status-badge";
import { ORDER_STATUS_BADGE, ORDER_STATUS_LABEL } from "@/features/orders/domain";
import type { Order } from "@/lib/supabase/types";

/** The order's status with what the kitchen should know: above central stock, or a delete request to answer. Branch and admin lists show the same. */
export function OrderStatusBadges({ order }: { order: Pick<Order, "status" | "stock_review_status" | "delete_request_status"> }) {
  return <span className="inline-flex flex-wrap items-center gap-1">
    <StatusBadge status={ORDER_STATUS_BADGE[order.status]} label={ORDER_STATUS_LABEL[order.status]} />
    {order.stock_review_status === "PENDING" && <StatusBadge status="low-stock" label="Above stock" />}
    {order.delete_request_status === "PENDING" && <StatusBadge status="error" label="Delete requested" />}
  </span>;
}
