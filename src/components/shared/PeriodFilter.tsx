"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FormSelect } from "@/components/shared/FormSelect";
import { formatDate } from "@/lib/format";
import { periodRange, shiftPeriod, type Period } from "@/lib/date-range";

export type PeriodValue = { period: Period | ""; date: string };

/** Filter by one day, week (Sunday to Saturday) or month: choose any date in it, then step back and forward. */
export function PeriodFilter({ id, label, value, today, onChange }: {
  id: string; label: string; value: PeriodValue; today: string; onChange: (value: PeriodValue) => void;
}) {
  const { period, date } = value;
  const range = period && date ? periodRange(period, date) : null;
  const move = (step: 1 | -1) => period && date && onChange({ period, date: shiftPeriod(period, date, step) });
  return <div className="space-y-1.5">
    <Label htmlFor={id}>{label}</Label>
    <FormSelect<Period | ""> id={id} value={period} onChange={(next) => onChange({ period: next, date: next ? date || today : "" })}
      options={[{ value: "", label: "All dates" }, { value: "day", label: "Day" }, { value: "week", label: "Week" }, { value: "month", label: "Month" }]} />
    {period && <>
      <div className="flex items-center gap-1">
        <Button variant="outline" size="icon" className="size-11 shrink-0 lg:size-10" aria-label={`Previous ${period}`} onClick={() => move(-1)}><ChevronLeft className="size-4" /></Button>
        <Input type="date" aria-label={period === "day" ? "Date" : `Any date in the ${period}`} className="min-w-0" value={date} onChange={(event) => event.target.value && onChange({ period, date: event.target.value })} />
        <Button variant="outline" size="icon" className="size-11 shrink-0 lg:size-10" aria-label={`Next ${period}`} onClick={() => move(1)}><ChevronRight className="size-4" /></Button>
      </div>
      {range && period !== "day" && <p aria-live="polite" className="text-xs text-muted-foreground">{formatDate(range.start)} – {formatDate(range.end)}</p>}
    </>}
  </div>;
}
