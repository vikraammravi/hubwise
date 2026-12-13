import type { CateringEvent, CateringStatus } from "@/lib/supabase/types";
import { businessDateKey } from "@/lib/date-range";
import type { StatusKind } from "@/components/ui/status-badge";

export const CATERING_STATUS_LABEL: Record<CateringStatus, string> = {
  INQUIRY: "Inquiry",
  CONFIRMED: "Confirmed",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
};

export const CATERING_STATUS_BADGE: Record<CateringStatus, StatusKind> = {
  INQUIRY: "pending",
  CONFIRMED: "in-stock",
  COMPLETED: "completed",
  CANCELLED: "error",
};

export const CATERING_STATUSES: CateringStatus[] = [
  "INQUIRY",
  "CONFIRMED",
  "COMPLETED",
  "CANCELLED",
];

/** A list filter as well as the stored statuses: past Confirmed events that still owe money. */
export type CateringView = CateringStatus | "PAYMENT_DUE" | "ALL";
export const CATERING_VIEW_LABEL: Record<CateringView, string> = { ALL: "All statuses", ...CATERING_STATUS_LABEL, PAYMENT_DUE: "Payment due" };
export const CATERING_VIEWS: CateringView[] = ["ALL", "INQUIRY", "CONFIRMED", "PAYMENT_DUE", "COMPLETED", "CANCELLED"];

type Money = Pick<CateringEvent, "total_amount" | "advance_paid">;
export const cateringBalance = (event: Money) => Math.max(0, Math.round((Number(event.total_amount) - Number(event.advance_paid ?? 0)) * 100) / 100);
/** The event is over and confirmed, but not fully paid: it stays open until the payment is recorded. */
export const paymentIsDue = (event: Money & Pick<CateringEvent, "status" | "event_datetime">) =>
  event.status === "CONFIRMED" && cateringBalance(event) > 0 && businessDateKey(event.event_datetime) < businessDateKey(new Date());
/** Status badge for a booking: past events with a balance read "Payment due". */
export const cateringStatusBadge = (event: Money & Pick<CateringEvent, "status" | "event_datetime">) => paymentIsDue(event)
  ? { status: "low-stock" as const, label: CATERING_VIEW_LABEL.PAYMENT_DUE }
  : { status: CATERING_STATUS_BADGE[event.status], label: CATERING_STATUS_LABEL[event.status] };

export function phoneHref(phone: string): string | null {
  const number = phone.trim();
  const digits = number.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  return `tel:${number.startsWith("+") ? "+" : ""}${digits}`;
}

export function localDateInput(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function whatsappHref(phone:string):string|null {
 const value=phone.trim();if(!/^[+\d\s().-]+$/.test(value))return null;let digits=value.replace(/\D/g, "");
 if(value.startsWith("+")){if(digits.length<8||digits.length>15||digits.startsWith("0"))return null;}
 else if(value.startsWith("00")){digits=digits.slice(2);if(digits.length<8||digits.length>15||digits.startsWith("0"))return null;}
 else if(digits.length===10)digits="1"+digits;
 else if(digits.length!==11||!digits.startsWith("1"))return null;
 return `https://wa.me/${digits}`;
}
