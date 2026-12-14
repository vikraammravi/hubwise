import { supabase } from "@/lib/supabase/client";
import {pageRange,lastPage} from "@/lib/pagination";
import type {Order,OrderStatus} from "@/lib/supabase/types";
export type OrderWithLocation = Order & { locations: { name: string } | null; pickup_requests: OrderPickupRequest[] };
export type OrderPickupRequest = { id: string; return_status: string | null; status: string; requested_at: string; reason: string | null;
  pickup_request_lines: { order_line_id: string; prepared_quantity: number; pickup_quantity: number; catalog_items: { name: string } | null }[] };

export type OrderFilters = { page: number; status: OrderStatus | "ALL" | "OPEN" | "BILLABLE" | "NEEDS_REVIEW"; startDate?: string; endDate?: string; branchId?: string };

export async function fetchOrders(filters: OrderFilters, signal: AbortSignal): Promise<{ rows: OrderWithLocation[]; count: number; page: number }> {
  if (filters.startDate && filters.endDate && filters.startDate > filters.endDate) return { rows: [], count: 0, page: 0 };
  let query = supabase.from("orders").select("*, locations(name), pickup_requests(id,return_status,status,requested_at,reason,pickup_request_lines(order_line_id,prepared_quantity,pickup_quantity,catalog_items(name)))", { count: "exact" }).order("created_at", { ascending: false }).order("id");
  if (filters.status === "OPEN") query = query.in("status", ["SUBMITTED", "PREPARING", "READY"]);
  else if (filters.status === "BILLABLE") query = query.eq("status", "COMPLETED").is("weekly_invoice_id", null);
  else if (filters.status === "NEEDS_REVIEW") query = query.or("delete_request_status.eq.PENDING,pickup_approval_status.eq.PENDING");
  else if (filters.status !== "ALL") query = query.eq("status", filters.status);
  if (filters.startDate) query = query.gte("order_date", filters.startDate);
  if (filters.endDate) query = query.lte("order_date", filters.endDate);
  if (filters.branchId) query = query.eq("location_id", filters.branchId);
  const result = await query.range(...pageRange(filters.page)).abortSignal(signal);
  if (result.error) throw new Error(result.error.message);
  if (filters.page > lastPage(result.count ?? 0)) return fetchOrders({ ...filters, page: lastPage(result.count ?? 0) }, signal);
  return { rows: (result.data ?? []) as OrderWithLocation[], count: result.count ?? 0, page: filters.page };
}

// Single browser path for status changes. Database triggers enforce stock
// deduction on Ready, pickup approval and role permissions.
export async function updateOrderStatus(orderId: string, status: OrderStatus): Promise<void> {
  const { error } = await supabase.from("orders").update({ status }).eq("id", orderId);
  if (error) throw new Error(error.message);
}
