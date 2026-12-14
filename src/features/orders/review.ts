import { supabase } from "@/lib/supabase/client";
import type { Order, PickupRequestLine } from "@/lib/supabase/types";

/** Largest quantity of one item in an order; the database enforces the same limit. */
export const MAX_ORDER_QUANTITY = 100000;

export type ReviewLine = { id: string; item_id: string; quantity: number; fulfilled_quantity: number; catalog_items: { name: string; unit_type: string; available_stock?: number | null } | null };

export const centralStock = (line: ReviewLine) => line.catalog_items?.available_stock ?? 0;
/** Lines asking for more than central stock shows right now. */
export const linesAboveStock = <T extends ReviewLine>(lines: T[]) => lines.filter((line) => line.fulfilled_quantity > centralStock(line));

type Reviewable = Pick<Order, "status" | "weekly_invoice_id" | "pickup_approval_status" | "delete_request_status">;
/** Submitted and cancelled orders go at once; the kitchen answers for the ones it has prepared. */
export const deletesAtOnce = (order: Pick<Order, "status">) => order.status === "SUBMITTED" || order.status === "CANCELLED";
export const canDeleteOrder = (order: Reviewable, returnPending = false) =>
  order.status !== "COMPLETED" && !order.weekly_invoice_id && order.pickup_approval_status !== "PENDING" && order.delete_request_status !== "PENDING" && !returnPending;

export async function reviewOrderStock(order: Pick<Order, "id" | "updated_at">, lines: ReviewLine[], approved: Record<string, number>, note: string): Promise<void> {
  const { error } = await supabase.rpc("review_order_stock", {
    p_order_id: order.id,
    p_lines: lines.map((line) => ({ line_id: line.id, quantity: approved[line.id] ?? line.fulfilled_quantity, stock: centralStock(line) })),
    p_note: note, p_expected_updated_at: order.updated_at,
  });
  if (error) throw new Error(error.message);
}

type PickupChange = Pick<PickupRequestLine, "order_line_id" | "prepared_quantity" | "pickup_quantity">;
/** Admin's answer to a changed pickup. Approving completes the order; reduced quantities go back into stock. */
export async function reviewPickup(request: { id: string; pickup_request_lines: PickupChange[] }, approve: boolean, note = ""): Promise<void> {
  const returns = Object.fromEntries(request.pickup_request_lines.filter((line) => line.pickup_quantity < line.prepared_quantity).map((line) => [line.order_line_id, true]));
  const { error } = await supabase.rpc("review_pickup", { p_request_id: request.id, p_approve: approve, p_note: note, p_returns: returns });
  if (error) throw new Error(error.message);
}

export async function requestOrderDelete(orderId: string, reason: string): Promise<"DELETED" | "PENDING"> {
  const { data, error } = await supabase.rpc("request_order_delete", { p_order_id: orderId, p_reason: reason });
  if (error) throw new Error(error.message);
  if (data !== "DELETED" && data !== "PENDING") throw new Error("The order could not be deleted. Refresh and try again.");
  return data;
}

/** Admin: removes the order without a branch request. The database returns a Ready order's stock. */
export async function deleteOrderAsAdmin(orderId: string, reason: string): Promise<void> {
  const { error } = await supabase.rpc("delete_order_as_admin", { p_order_id: orderId, p_reason: reason });
  if (error) throw new Error(error.message);
}

export async function withdrawOrderDelete(orderId: string): Promise<void> {
  const { error } = await supabase.rpc("withdraw_order_delete", { p_order_id: orderId });
  if (error) throw new Error(error.message);
}

export async function reviewOrderDelete(orderId: string, approve: boolean, note: string): Promise<void> {
  const { error } = await supabase.rpc("review_order_delete", { p_order_id: orderId, p_approve: approve, p_note: note });
  if (error) throw new Error(error.message);
}
