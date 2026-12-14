"use client";

import { useCallback, useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Banner } from "@/components/shared/Banner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ALL_DATES, completeRange, DateRangeFilter, rangeProblem, type DateRange } from "@/components/shared/DateRangeFilter";
import { RecordPaymentDialog } from "@/features/catering/components/RecordPaymentDialog";
import { FormSelect } from "@/components/shared/FormSelect";
import { Label } from "@/components/ui/label";
import { FilterBar } from "@/components/shared/FilterBar";
import { CateringEventDialog,type SavedCateringEvent } from "@/features/catering/components/CateringEventDialog";
import { businessDateKey } from "@/lib/date-range";
import { formatDate } from "@/lib/format";
import { CateringTable } from "@/features/catering/components/CateringTable";
import { completePastCatering, countPaymentDue, fetchCatering, deleteCatering, fetchCentralCateringLocation } from "@/features/catering/data";
import { useAsyncData } from "@/lib/useAsyncData";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { PAGE_SIZE } from "@/lib/pagination";
import { Pagination } from "@/components/shared/Pagination";

import { useCurrentUser } from "@/lib/useCurrentUser";
import { cateringBalance, CATERING_VIEWS, CATERING_VIEW_LABEL, paymentIsDue, type CateringView } from "@/features/catering/domain";
import type { CateringEvent, CateringFulfillment } from "@/lib/supabase/types";

export function CateringScreen({central=false}:{central?:boolean}) {
  const { profile,loading:userLoading,error:userError } = useCurrentUser();
  const centralLocation=useAsyncData(fetchCentralCateringLocation,{enabled:central});
  const locationId = central ? centralLocation.data : profile?.location_id ?? null;
  const businessDate=businessDateKey(new Date());
  const maintain=useCallback(()=>completePastCatering(locationId!,businessDate),[locationId,businessDate]);
  const completion=useAsyncData(maintain,{enabled:!!locationId});
  const [page,setPage]=useState(0);


  const [editing, setEditing] = useState<CateringEvent | null>(null);
  const [paying, setPaying] = useState<CateringEvent | null>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<CateringView>("CONFIRMED");
  const [statusChosen,setStatusChosen]=useState(false);
  const [fulfillment, setFulfillment] = useState<CateringFulfillment | "ALL">("ALL");
  const [when,setWhen]=useState<DateRange>(ALL_DATES);
  const {start:startDate,end:endDate}=completeRange(when);
  const dateProblem=rangeProblem(when);
  const [autoSelectedDate,setAutoSelectedDate]=useState(false);
  const [savedMessage,setSavedMessage]=useState<string|null>(null);

  const debouncedSearch=useDebouncedValue(search);
  const effectiveSearch=search===""?"":debouncedSearch;
  const load=useCallback((signal:AbortSignal)=>fetchCatering({page,search:effectiveSearch,status,fulfillment,startDate,endDate,locationId:locationId??undefined},signal),[page,effectiveSearch,status,fulfillment,locationId,startDate,endDate]);
  const {data,loading,error,refresh}=useAsyncData(load,{enabled:!!locationId&&completion.data===locationId,pollInterval:60000});
  const loadDue=useCallback((signal:AbortSignal)=>countPaymentDue(locationId!,signal),[locationId]);
  const due=useAsyncData(loadDue,{enabled:!!locationId&&completion.data===locationId,pollInterval:60000});
  async function handleDelete(id:string){await deleteCatering(id);void due.refresh(true);await refresh(true);}
  function handlePaid(message:string){setPaying(null);setSavedMessage(message);void due.refresh(true);void refresh(true);}
  function showPaymentDue(){setStatus("PAYMENT_DUE");setStatusChosen(false);setWhen(ALL_DATES);setAutoSelectedDate(false);setFulfillment("ALL");setSearch("");setSavedMessage(null);setPage(0);}
  // Choosing dates from the default view shows every booking in them, unless the user picked Confirmed.
  function changeDates(value:DateRange){if((value.start||value.end)&&!when.start&&!when.end&&status==="CONFIRMED"&&!statusChosen)setStatus("ALL");setWhen(value);setAutoSelectedDate(false);setSavedMessage(null);setPage(0);}
  function handleSaved(saved:SavedCateringEvent){
    const nextDate=businessDateKey(saved.event_datetime);
    const past=nextDate<businessDateKey(new Date());
    const nextStatus: CateringView=paymentIsDue(saved)?"PAYMENT_DUE":saved.status==="CONFIRMED"&&past&&cateringBalance(saved)===0?"COMPLETED":saved.status;
    const sameFilters=status===nextStatus&&when.start===nextDate&&when.end===nextDate&&fulfillment==="ALL"&&search===""&&page===0;
    setEditing(null);setStatus(nextStatus);setStatusChosen(false);setFulfillment("ALL");setWhen({start:nextDate,end:nextDate});setAutoSelectedDate(true);setSearch("");setPage(0);
    setSavedMessage(`Booking saved. Showing ${CATERING_VIEW_LABEL[nextStatus]} bookings for ${formatDate(saved.event_datetime)}.`);
    void due.refresh(true);
    if(sameFilters)void refresh(true);
  }
  return <div className="max-w-[1200px] mx-auto space-y-4 min-w-0">
    <PageHeader title="Catering" subtitle={central?"Manage central-kitchen bookings, customer calls, and payments.":"Manage bookings, customer calls, and payments."} actions={<CateringEventDialog locationId={locationId} trigger={<Button disabled={!locationId}>Add Event</Button>} onSaved={handleSaved} />} />
    {savedMessage&&<Banner tone="success">{savedMessage}</Banner>}
    {(error||completion.error||centralLocation.error||userError)&&<Banner tone="danger">{error||completion.error||centralLocation.error||userError}</Banner>}
    {!!due.data&&status!=="PAYMENT_DUE"&&<Banner tone="warn"><p>{due.data===1?"1 past event still has a payment due.":`${due.data} past events still have a payment due.`} They stay open until the payment is recorded.</p><Button variant="outline" size="sm" className="mt-2 min-h-11 lg:min-h-9" onClick={showPaymentDue}>Show Payment Due</Button></Banner>}
    <p className="text-sm text-muted-foreground">Today’s and upcoming confirmed bookings are shown by default. Choose a status, or a start and end date, to see others.</p>
    <FilterBar columns={4} className="xl:grid-cols-[minmax(0,1fr)_minmax(0,150px)_minmax(0,150px)_minmax(0,150px)_minmax(0,150px)_auto] xl:items-start xl:[&>button]:mt-5">
      <div className="space-y-1.5 sm:col-span-2 xl:col-span-1"><Label htmlFor="catering-search">Search customers</Label><Input id="catering-search" className="h-10" type="search" value={search} onChange={(event) => {setSearch(event.target.value);setPage(0);}} placeholder="Name or phone number" /></div>
      <div className="space-y-1.5"><Label htmlFor="catering-status">Status</Label><FormSelect<CateringView> id="catering-status" value={status} onChange={value=>{setStatus(value);setStatusChosen(true);if(value==="ALL"&&autoSelectedDate){setWhen(ALL_DATES);setAutoSelectedDate(false);}setSavedMessage(null);setPage(0);}} options={CATERING_VIEWS.map(value=>({value,label:CATERING_VIEW_LABEL[value]}))}/></div>
      <div className="space-y-1.5 self-start"><Label htmlFor="catering-fulfillment">Pickup / Delivery</Label><FormSelect<CateringFulfillment|"ALL"> id="catering-fulfillment" value={fulfillment} onChange={value=>{setFulfillment(value);setSavedMessage(null);setPage(0);}} options={[{value:"ALL",label:"All methods"},{value:"PICKUP",label:"Pickup"},{value:"DELIVERY",label:"Delivery"}]}/></div>
      <DateRangeFilter id="catering-date" value={when} onChange={changeDates}/>
      <Button variant="outline" onClick={()=>{setSearch("");setStatus("CONFIRMED");setStatusChosen(false);setFulfillment("ALL");setWhen(ALL_DATES);setAutoSelectedDate(false);setSavedMessage(null);setPage(0);}}>Clear filters</Button>
    </FilterBar>
    {/* Below laptop width the filters close, so the reason for an unexpected list is repeated here. */}
    {dateProblem&&<p className="text-sm text-[#DC2626] lg:hidden">{dateProblem}</p>}
    <CateringTable events={data?.rows??null} loading={loading||userLoading||centralLocation.loading} onEdit={setEditing} onPayment={setPaying} onDelete={handleDelete} />
    <Pagination page={data?.page??page} pageSize={PAGE_SIZE} count={data?.count??0} busy={loading} onChange={setPage}/>
    {paying && <RecordPaymentDialog key={paying.id} event={paying} onOpenChange={(open) => !open && setPaying(null)} onSaved={handlePaid} />}
    {editing && <CateringEventDialog key={editing.id} event={editing} locationId={locationId} open onOpenChange={(open) => !open && setEditing(null)} onSaved={handleSaved} />}
  </div>;
}
