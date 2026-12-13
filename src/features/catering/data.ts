import { supabase } from "@/lib/supabase/client";
import { lastPage, pageRange, searchFilter } from "@/lib/pagination";
import type { CateringEvent, CateringFulfillment } from "@/lib/supabase/types";
import { cateringBalance, type CateringView } from "@/features/catering/domain";
import { businessDateKey, businessDayStart } from "@/lib/date-range";
export type CateringFilters = {page:number;search:string;status:CateringView;fulfillment?:CateringFulfillment|"ALL";locationId?:string;startDate?:string;endDate?:string};
const maintenance=new Map<string,{day:string;request:Promise<string>}>();
export function completePastCatering(locationId:string,day=businessDateKey(new Date())):Promise<string>{
  const previous=maintenance.get(locationId);
  if(previous?.day===day)return previous.request;
  const request=(async()=>{
    const {error}=await supabase.rpc("complete_past_catering_events",{p_location_id:locationId});
    if(error)throw new Error(error.message);
    return locationId;
  })();
  maintenance.set(locationId,{day,request});
  void request.catch(()=>{if(maintenance.get(locationId)?.request===request)maintenance.delete(locationId);});
  return request;
}
export async function fetchCentralCateringLocation(signal:AbortSignal):Promise<string> {
  const {data,error}=await supabase.from("locations").select("id").eq("is_central",true).limit(2).abortSignal(signal);
  if(error)throw new Error(error.message);
  if(data?.length!==1)throw new Error("Set up one central-kitchen location in Branch List before adding central catering events.");
  return data[0].id;
}
export async function fetchCatering(filters:CateringFilters,signal:AbortSignal,asOf=new Date().toISOString()):Promise<{rows:CateringEvent[];count:number;page:number}> {
  if(filters.startDate&&filters.endDate&&filters.startDate>filters.endDate)return {rows:[],count:0,page:0};
  let query = supabase.from("catering_events").select("*",{count:"exact"}).order("event_datetime",{ascending:filters.status!=="COMPLETED"}).order("id");
  if(filters.locationId)query=query.eq("location_id",filters.locationId);
  if(filters.fulfillment && filters.fulfillment!=="ALL")query=query.eq("fulfillment_method",filters.fulfillment);
  if(filters.status!=="ALL") query=query.eq("status",filters.status==="PAYMENT_DUE"?"CONFIRMED":filters.status);
  // Past Confirmed events are the unpaid ones; the paid ones are completed automatically.
  if(filters.status==="PAYMENT_DUE")query=query.lt("event_datetime",businessDayStart(businessDateKey(asOf)));
  if(filters.status==="CONFIRMED")query=query.gte("event_datetime",businessDayStart(businessDateKey(asOf)));
  if(filters.startDate)query=query.gte("event_datetime",businessDayStart(filters.startDate));
  if(filters.endDate)query=query.lt("event_datetime",businessDayStart(filters.endDate,true));
  if(filters.search.trim()) query=query.or(searchFilter(["customer_name","customer_phone"],filters.search));
  const result=await query.range(...pageRange(filters.page)).abortSignal(signal);
  if(result.error) throw new Error(result.error.message);
  const count=result.count??0;
  if(filters.page>lastPage(count)) return fetchCatering({...filters,page:lastPage(count)},signal,asOf);
  return {rows:result.data??[],count,page:filters.page};
}
/** Past events at this location that are still waiting for money. */
export async function countPaymentDue(locationId:string,signal:AbortSignal):Promise<number> {
  const {count,error}=await supabase.from("catering_events").select("id",{count:"exact",head:true}).eq("location_id",locationId).eq("status","CONFIRMED").lt("event_datetime",businessDayStart(businessDateKey(new Date()))).abortSignal(signal);
  if(error)throw new Error(error.message);
  return count??0;
}
export async function recordCateringPayment(event:CateringEvent,amount:number):Promise<void> {
  const paid=Math.round((Number(event.advance_paid)+amount)*100)/100;
  // Only if nobody recorded another payment meanwhile. The database works out the balance and completes past events.
  const {data,error}=await supabase.from("catering_events").update({advance_paid:paid,balance_due:cateringBalance({...event,advance_paid:paid})}).eq("id",event.id).eq("advance_paid",event.advance_paid).eq("total_amount",event.total_amount).select("id");
  if(error)throw new Error(error.message);
  if(!data?.length)throw new Error("This booking changed. Refresh the page and check the balance.");
}
export async function deleteCatering(id:string):Promise<void> {
  const {error}=await supabase.from("catering_events").delete().eq("id",id);
  if(error) throw new Error(error.message);
}
