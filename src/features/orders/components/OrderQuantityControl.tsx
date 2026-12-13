import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MAX_ORDER_QUANTITY } from "@/features/orders/review";
import type { CatalogItem } from "@/lib/supabase/types";

export function OrderQuantityControl({item,quantity,disabled,onQuantity}:{
  item:CatalogItem;quantity:number;disabled:boolean;onQuantity:(item:CatalogItem,quantity:number)=>void;
}) {
  const above=quantity>item.available_stock;
  return <div><div className="flex items-center justify-end gap-1">
    <Button variant="outline" size="icon" className="size-11 lg:h-10 lg:w-9" disabled={disabled||quantity===0} aria-label={`Decrease ${item.name}`} onClick={()=>onQuantity(item,quantity-1)}><Minus className="size-3.5"/></Button>
    <Input aria-label={`Order quantity for ${item.name}`} type="number" inputMode="numeric" min={0} max={MAX_ORDER_QUANTITY} step={1} value={quantity===0?"":quantity} placeholder="0" disabled={disabled} aria-describedby={above?`above-stock-${item.id}`:undefined} onChange={event=>onQuantity(item,Number(event.target.value))} className="w-16 h-11 lg:h-10 px-1 text-center text-base lg:text-sm"/>
    <Button size="icon" className="size-11 lg:h-10 lg:w-9" disabled={disabled||quantity>=MAX_ORDER_QUANTITY} aria-label={`Increase ${item.name}`} onClick={()=>onQuantity(item,quantity+1)}><Plus className="size-3.5"/></Button>
  </div>{above&&<p id={`above-stock-${item.id}`} className="mt-1 text-right text-xs whitespace-normal text-saffron-hover">{quantity-item.available_stock} above central stock</p>}</div>;
}
