"use client";
import { FilterBar } from "@/components/shared/FilterBar";
import { CardActions } from "@/components/shared/CardActions";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { DeleteOrderDialog } from "@/features/orders/components/DeleteOrderDialog";
import { canDeleteOrder } from "@/features/orders/review";
import { OrderStatusBadges } from "@/features/orders/components/OrderReviewBadges";
import { PickupApprovalBadge } from "@/features/orders/components/PickupApprovalBadge";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { Banner } from "@/components/shared/Banner";
import {
  ORDER_STATUS_LABEL,
  nextAdminStatus,
} from "@/features/orders/domain";
import type { OrderStatus } from "@/lib/supabase/types";
import { fetchOrders, updateOrderStatus, type OrderFilters } from "@/features/orders/admin-data";
import { fetchLocations } from "@/features/locations/data";
import { lastPage, PAGE_SIZE } from "@/lib/pagination";
import { type OrderWithLocation } from "@/features/orders/admin-data";
import { FormSelect } from "@/components/shared/FormSelect";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { useAsyncData } from "@/lib/useAsyncData";
import { Pagination } from "@/components/shared/Pagination";
import { formatMoney, formatDate, POLL_INTERVAL } from "@/lib/format";
import { RecordCards } from "@/components/shared/RecordCards";
import { useCompactLayout } from "@/lib/useCompactLayout";
import { Button } from "@/components/ui/button";
import { BusinessLink, useBusinessHref } from "@/features/workspaces/BusinessLink";

const STATUS_FILTERS: { value: OrderFilters["status"]; label: string }[] = [
  { value: "ALL", label: "All statuses" },
  { value: "NEEDS_REVIEW", label: "Needs review" },
  ...Object.entries(ORDER_STATUS_LABEL).map(([value, label]) => ({ value: value as OrderStatus, label })),
];

export default function AdminOrdersPage() {
  const router = useRouter();
  const businessHref = useBusinessHref();
  const compact=useCompactLayout();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [branchId,setBranchId]=useState("");const [date,setDate]=useState("");
  const [status,setStatus]=useState<OrderFilters["status"]>("ALL");
  const branches=useAsyncData(fetchLocations);
  const load = useCallback((signal: AbortSignal) => fetchOrders({ page, status,branchId,startDate:date,endDate:date }, signal), [page,status,branchId,date]);
  const { data, loading, error: loadError, refresh } = useAsyncData(load, { pollInterval: POLL_INTERVAL });
  const rows = data?.rows ?? null;

  async function updateStatus(id: string, status: OrderStatus) {
    setError(null);setNotice(null);
    if (status === "COMPLETED") {
      router.push(businessHref(`/admin/orders/${id}?pickup=1`));
      return;
    }
    try {
      await updateOrderStatus(id, status);
      await refresh(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update status");
    }
  }

  const statusControl=(r:OrderWithLocation)=>r.status === "COMPLETED" ? null : r.stock_review_status === "PENDING" || r.delete_request_status === "PENDING" ? (
        <Button asChild><BusinessLink onClick={event=>event.stopPropagation()} href={`/admin/orders/${r.id}`}>Review</BusinessLink></Button>
      ) : (
        <FormSelect<OrderStatus>
          aria-label={`Status for order ${r.order_number}`}
          value={r.status}
          disabled={r.status === "CANCELLED" || r.pickup_approval_status === "PENDING" || r.pickup_requests?.some(request => request.return_status === "PENDING")}
          onClick={(e) => e.stopPropagation()}
          onChange={value=>updateStatus(r.id,value)}
          options={([r.status,r.status === "READY" ? "COMPLETED" : nextAdminStatus(r.status),...(r.status==="SUBMITTED"||r.status==="PREPARING"?["CANCELLED"]:[])].filter(Boolean) as OrderStatus[]).map(value=>({value,label:ORDER_STATUS_LABEL[value]}))}
        />
      );
  async function orderDeleted(order:OrderWithLocation) {
    setError(null);setNotice(`Order #${order.order_number} was deleted.`);
    if(page>lastPage((data?.count??1)-1))setPage(page-1);else await refresh(true);
  }
  const deleteControl=(r:OrderWithLocation)=>canDeleteOrder(r,r.pickup_requests?.some(request=>request.return_status==="PENDING"))?(
    <DeleteOrderDialog order={r} asAdmin onDone={()=>orderDeleted(r)} trigger={<Button variant="outline" size={compact?"default":"icon"} className="shrink-0 text-destructive" aria-label={`Delete order ${r.order_number}`}><Trash2 className="size-4"/>{compact&&"Delete"}</Button>}/>
  ):null;
  const columns: Column<OrderWithLocation>[] = [
    {
      key: "num",
      header: "Order #",
      render: (r) => <span className="font-medium">#{r.order_number}</span>,
    },
    { key: "branch", header: "Branch", render: (r) => r.locations?.name ?? "—" },
    {
      key: "date",
      header: "Submitted",
      hideOn: "sm",
      render: (r) => formatDate(r.created_at),
    },
    { key: "pickupDate", header: "Pickup Date", render: r => r.pickup_date ? formatDate(r.pickup_date) : "—" },
    {
      key: "requested",
      header: "Requested",
      align: "right",
      render: (r) => formatMoney(r.total_amount),
    },
    {
      key: "final",
      header: "Final",
      align: "right",
      render: (r) => formatMoney(r.final_total_amount),
    },
    {
      key: "status",
      header: "Status",
      render: (r) => (
        <OrderStatusBadges order={r} />
      ),
    },
    { key: "approval", header: "Pickup Approval", render: (r) => <PickupApprovalBadge requests={r.pickup_requests ?? []} /> },
    {
      key: "advance",
      header: "",
      align: "right",
      render:r=><div className="flex items-center justify-end gap-2">{statusControl(r)}{deleteControl(r)}</div>,
    },
  ];

  return (
    <div className="max-w-[1300px] mx-auto space-y-5">
      <PageHeader
        title="Branch Orders"
        subtitle="Incoming orders from branches — advance them through the fulfillment flow."
      />
      {(error || loadError || branches.error) && <Banner tone="danger">{error || loadError || branches.error}</Banner>}
      {notice && <Banner tone="success">{notice}</Banner>}
      <FilterBar columns={3}>
        <div className="space-y-1.5"><Label htmlFor="orders-branch">Branch</Label><FormSelect id="orders-branch" value={branchId} onChange={value=>{setBranchId(value);setPage(0);}} options={[{value:"",label:"All branches"},...(branches.data??[]).filter(branch=>!branch.is_central).map(branch=>({value:branch.id,label:branch.name}))]}/></div>
        <div className="space-y-1.5"><Label htmlFor="orders-status">Status</Label><FormSelect<OrderFilters["status"]> id="orders-status" value={status} onChange={value=>{setStatus(value);setPage(0);}} options={STATUS_FILTERS}/></div>
        <div className="space-y-1.5"><Label htmlFor="orders-date">Order Date</Label><Input id="orders-date" type="date" className="h-10" value={date} onChange={event=>{setDate(event.target.value);setPage(0);}}/></div>
      </FilterBar>
      {compact?<RecordCards data={rows} loading={loading} rowKey={row=>row.id} emptyTitle="No branch orders yet">{row=><>
        <div className="flex items-start justify-between gap-2"><div><h3 className="font-medium">Order #{row.order_number}</h3><p className="text-sm break-words">{row.locations?.name??"—"}</p></div><OrderStatusBadges order={row}/></div>
        <p className="text-xs text-muted-foreground">Submitted: {formatDate(row.created_at)} · Pickup: {row.pickup_date ? formatDate(row.pickup_date) : "—"}</p>
        <dl className="grid grid-cols-2 gap-3 text-sm"><div><dt className="text-xs text-muted-foreground">Requested</dt><dd>{formatMoney(row.total_amount)}</dd></div><div><dt className="text-xs text-muted-foreground">Final</dt><dd>{formatMoney(row.final_total_amount)}</dd></div></dl>
        <div><p className="text-xs text-muted-foreground">Pickup Approval</p><PickupApprovalBadge requests={row.pickup_requests??[]}/></div>
        <CardActions className="border-t pt-3">{statusControl(row)}<Button asChild variant="outline"><BusinessLink href={`/admin/orders/${row.id}`}>View Order</BusinessLink></Button>{deleteControl(row)}</CardActions>
      </>}</RecordCards>:<DataTable
        // Tighter columns on laptops keep the status menu and Delete in view without scrolling sideways.
        tableClassName="max-2xl:[&_:is(th,td)]:px-1.5 max-2xl:[&_:is(th,td):first-child]:pl-3"
        data={rows}
        columns={columns}
        loading={loading}
        rowKey={(r) => r.id}
        onRowClick={(r) => router.push(businessHref(`/admin/orders/${r.id}`))}
        emptyTitle="No branch orders yet"
      />}
      <Pagination page={data?.page ?? page} pageSize={PAGE_SIZE} count={data?.count ?? 0} busy={loading} onChange={setPage} />
    </div>
  );
}
