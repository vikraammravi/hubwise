"use client";
import { FilterBar } from "@/components/shared/FilterBar";
import { CardActions } from "@/components/shared/CardActions";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { BusinessLink, useBusinessHref } from "@/features/workspaces/BusinessLink";
import { supabase } from "@/lib/supabase/client";
import { useAsyncData } from "@/lib/useAsyncData";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { FormSelect } from "@/components/shared/FormSelect";
import { PAGE_SIZE, lastPage, pageRange } from "@/lib/pagination";
import { formatMoney, formatDate, POLL_INTERVAL } from "@/lib/format";
import { ORDER_STATUS_LABEL } from "@/features/orders/domain";
import type { Order, OrderStatus } from "@/lib/supabase/types";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Trash2 } from "lucide-react";
import { OrderStatusBadges } from "@/features/orders/components/OrderReviewBadges";
import { DeleteOrderDialog } from "@/features/orders/components/DeleteOrderDialog";
import { canDeleteOrder, deletesAtOnce } from "@/features/orders/review";
import { PickupApprovalBadge } from "@/features/orders/components/PickupApprovalBadge";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/shared/PageHeader";
import { DataTable, type Column } from "@/components/shared/DataTable";
import { Banner } from "@/components/shared/Banner";
import { FilterTabs } from "@/components/shared/FilterTabs";
import { Pagination } from "@/components/shared/Pagination";
import { WeeklyInvoiceList } from "@/features/billing/components/WeeklyInvoiceList";
import { RecordCards } from "@/components/shared/RecordCards";
import { useCompactLayout } from "@/lib/useCompactLayout";

type BranchOrder = Order & { weekly_invoices: { sent_at: string | null } | null; pickup_requests: { status: "PENDING"|"APPROVED"|"REJECTED"; return_status: string|null; requested_at:string }[] };
const STATUS_OPTIONS: {value:OrderStatus|"ALL";label:string}[] = [
  {value:"ALL",label:"All statuses"},
  ...Object.entries(ORDER_STATUS_LABEL).map(([value,label])=>({value:value as OrderStatus,label})),
];
export default function BranchInvoicesPage() {
  const router = useRouter();
  const businessHref = useBusinessHref();
  const compact=useCompactLayout();
  const [section, setSection] = useState<"orders" | "invoices">("orders");
  useEffect(()=>{const timer=window.setTimeout(()=>{if(new URLSearchParams(window.location.search).get("tab")==="invoices")setSection("invoices");},0);return()=>window.clearTimeout(timer);},[]);
  const [startDate,setStartDate]=useState("");
  const [endDate,setEndDate]=useState("");
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<OrderStatus | "ALL">("ALL");
  const [notice,setNotice]=useState<string|null>(null);
  const orderSearch = useDebouncedValue(search.trim().replace(/^#/, ""));
  const load = useCallback(async (signal: AbortSignal) => {
    if (orderSearch && (!/^\d+$/.test(orderSearch) || !Number.isSafeInteger(Number(orderSearch)))) return { rows: [], count: 0 };
    let query = supabase.from("orders")
      .select("*, weekly_invoices(sent_at), pickup_requests(status,return_status,requested_at)", { count: "exact" })
      .order("created_at", { ascending: false }).order("id");
    if (status !== "ALL") query = query.eq("status", status);
    if (orderSearch) query = query.eq("order_number", Number(orderSearch));
    const { data, error, count } = await query.range(...pageRange(page)).abortSignal(signal);
    if (error) throw new Error(error.message);
    return { rows: (data ?? []) as BranchOrder[], count: count ?? 0 };
  }, [page, status, orderSearch]);
  const { data, loading, error, refresh } = useAsyncData(load, { enabled: section === "orders", pollInterval: POLL_INTERVAL });
  const ActionContainer=compact?CardActions:"div";
  const orderActions=(order:BranchOrder)=><ActionContainer className={compact?undefined:"flex flex-wrap gap-2"}><Button asChild size="sm" variant="outline"><BusinessLink onClick={event=>event.stopPropagation()} href={`/branch/invoices/${order.id}`}>View Order</BusinessLink></Button>{order.status==="SUBMITTED"&&<Button asChild size="sm"><BusinessLink onClick={event=>event.stopPropagation()} href={`/branch/order?edit=${order.id}`}>Edit Order</BusinessLink></Button>}{canDeleteOrder(order,order.pickup_requests?.some(request=>request.return_status==="PENDING"))&&<DeleteOrderDialog order={order} onDone={async result=>{setNotice(result==="DELETED"?`Order #${order.order_number} was deleted.`:`The central kitchen was asked to delete order #${order.order_number}.`);if(result==="DELETED"&&page>lastPage((data?.count??1)-1))setPage(page-1);else await refresh(true);}} trigger={<Button size="sm" variant="outline" className="text-destructive" aria-label={`${deletesAtOnce(order)?"Delete":"Ask to delete"} order ${order.order_number}`}><Trash2 className="size-4"/>{deletesAtOnce(order)?"Delete":"Ask to Delete"}</Button>}/>}</ActionContainer>;
  const columns: Column<BranchOrder>[] = [
    { key: "number", header: "Order #", render: order => <span className="font-medium">#{order.order_number}</span> },
    { key: "date", header: "Placed", render: order => formatDate(order.order_date) },
    { key: "pickupDate", header: "Pickup Date", render: order => order.pickup_date ? formatDate(order.pickup_date) : "—" },
    { key: "total", header: "Total", align: "right", render: order => formatMoney(order.final_total_amount) },
    { key: "status", header: "Status", render: order => <OrderStatusBadges order={order}/> },
    { key: "approval", header: "Pickup Approval", render: order => <PickupApprovalBadge requests={order.pickup_requests ?? []} /> },
    { key: "view", header: "", render: orderActions },
  ];
  const emptyTitle=search.trim()||status!=="ALL"?"No matching orders":"No orders yet";
  const emptyBody=search.trim()||status!=="ALL"?"Try another order number or status.":"Choose Place Order to place your first order.";
  const orderList=compact?<RecordCards data={data?.rows??null} loading={loading} rowKey={order=>order.id} emptyTitle={emptyTitle} emptyBody={emptyBody}>{order=><>
    <div className="flex items-start justify-between gap-2"><div><h3 className="font-medium">Order #{order.order_number}</h3><p className="text-xs text-muted-foreground">{formatDate(order.order_date)}</p></div><OrderStatusBadges order={order}/></div>
    <p className="text-xs text-muted-foreground">Pickup: {order.pickup_date ? formatDate(order.pickup_date) : "—"}</p>
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm"><div><p className="text-xs text-muted-foreground">Pickup Approval</p><PickupApprovalBadge requests={order.pickup_requests??[]}/></div><div className="text-right"><p className="text-xs text-muted-foreground">Total</p><p className="font-medium">{formatMoney(order.final_total_amount)}</p></div></div>
    <div className="border-t pt-3">{orderActions(order)}</div>
  </>}</RecordCards>:<DataTable data={data?.rows??null} columns={columns} loading={loading} rowKey={order=>order.id} onRowClick={order=>router.push(businessHref(`/branch/invoices/${order.id}`))} emptyTitle={emptyTitle} emptyBody={emptyBody}/>;
  return <div className="max-w-[1100px] mx-auto space-y-5">
    <PageHeader title="Orders" subtitle="Track your orders and view combined invoices." actions={<Button asChild><BusinessLink href="/branch/order">Place Order</BusinessLink></Button>} />
    <FilterTabs tabs={[{value:"orders",label:"Orders"},{value:"invoices",label:"Invoices"}]} value={section} onChange={setSection} />
    {section === "orders" ? <><FilterBar><div className="space-y-1.5"><Label htmlFor="branch-order-search">Search Order Number</Label><Input id="branch-order-search" type="search" className="h-10 cursor-text" placeholder="e.g. #15" value={search} onChange={event=>{setSearch(event.target.value);setPage(0);}}/></div><div className="space-y-1.5"><Label htmlFor="branch-order-status">Status</Label><FormSelect id="branch-order-status" value={status} onChange={value=>{setStatus(value);setPage(0);}} options={STATUS_OPTIONS}/></div></FilterBar>{notice && <Banner tone="success">{notice}</Banner>}{error && <Banner tone="danger">{error}</Banner>}{orderList}<Pagination page={page} pageSize={PAGE_SIZE} count={data?.count ?? 0} busy={loading} onChange={setPage} /></> : <div className="space-y-3"><p className="text-sm text-muted-foreground">Combined invoices sent by central admin. Open an invoice to see its items, totals and included orders.</p><FilterBar columns={3}><div className="space-y-1.5"><Label htmlFor="branch-invoice-from">From Date</Label><Input id="branch-invoice-from" type="date" value={startDate} max={endDate||undefined} onChange={event=>setStartDate(event.target.value)}/></div><div className="space-y-1.5"><Label htmlFor="branch-invoice-to">To Date</Label><Input id="branch-invoice-to" type="date" value={endDate} min={startDate||undefined} onChange={event=>setEndDate(event.target.value)}/></div><Button variant="outline" onClick={()=>{setStartDate("");setEndDate("");}}>Clear Dates</Button></FilterBar>{startDate&&endDate&&startDate>endDate?<Banner tone="danger">From date must be on or before to date.</Banner>:<WeeklyInvoiceList key={`${startDate}-${endDate}`} filters={{branchId:"",startDate,endDate}} mode="sent" isAdmin={false}/>}</div>}
  </div>;
}
