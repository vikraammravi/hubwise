"use client";

import { useState } from "react";
import { DateBox, focusDay } from "@/components/shared/DatePicker";
import { RangeCalendar } from "@/components/shared/RangeCalendar";
import { Button } from "@/components/ui/button";
import { useCompactLayout } from "@/lib/useCompactLayout";

export type DateRange = { start: string; end: string };
export const ALL_DATES: DateRange = { start: "", end: "" };
type Edge = keyof DateRange;
const LABEL: Record<Edge, string> = { start: "Start Date", end: "End Date" };

/** Start Date and End Date fields for a FilterBar, chosen on a calendar. Both days are included, and either can be left empty. */
export function DateRangeFilter({ id, value, onChange, labels = LABEL, disabled }: { id: string; value: DateRange; onChange: (value: DateRange) => void; labels?: Record<Edge, string>; disabled?: boolean }) {
  return <>
    <DateField edge="start" label={labels.start} id={id} value={value} onChange={onChange} disabled={disabled} />
    <DateField edge="end" label={labels.end} id={id} value={value} onChange={onChange} disabled={disabled} />
  </>;
}

function DateField({ edge, label, id, value, onChange, disabled }: { edge: Edge; label: string; disabled?: boolean; id: string; value: DateRange; onChange: (value: DateRange) => void }) {
  // In the phone filter sheet, only a modal calendar can scroll and be closed without closing the sheet too.
  const modal = useCompactLayout();
  const [open, setOpen] = useState(false);
  // Start Date goes on to ask for the end date in the same calendar.
  const [picking, setPicking] = useState<Edge>(edge);
  const date = value[edge];
  function changeOpen(next: boolean) {
    if (next) setPicking(edge);
    setOpen(next);
  }
  function pick(picked: string) {
    if (picking === "end") {
      onChange({ ...value, end: picked });
      setOpen(false);
      return;
    }
    onChange({ start: picked, end: value.end < picked ? "" : value.end });
    setPicking("end");
  }
  return <DateBox id={`${id}-${edge}`} label={label} date={date} placeholder="Any date" disabled={disabled} modal={modal} open={open} onOpenChange={changeOpen}>
    <p aria-live="polite" className="px-1 pb-1 text-muted-foreground">{picking === "start" ? "Choose the first day" : "Choose the last day"}</p>
    <RangeCalendar start={value.start} end={value.end} openAt={date || value.start || value.end} min={picking === "end" ? value.start : undefined} onPick={pick} />
    <div className="flex justify-between gap-2 border-t pt-2">
      <Button variant="ghost" className="h-11 lg:h-9" disabled={!value.start && !value.end} onClick={event => { focusDay(event.currentTarget.closest("[role=dialog]")); onChange(ALL_DATES); setPicking(edge); }}>Clear dates</Button>
      <Button variant="outline" className="h-11 lg:h-9" onClick={() => setOpen(false)}>Done</Button>
    </div>
  </DateBox>;
}
