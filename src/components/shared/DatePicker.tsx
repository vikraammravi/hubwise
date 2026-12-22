"use client";

import { useState, type ReactNode } from "react";
import { CalendarDays } from "lucide-react";
import { FormField } from "@/components/shared/FormField";
import { RangeCalendar } from "@/components/shared/RangeCalendar";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

export const focusDay = (calendar: Element | null) => calendar?.querySelector<HTMLElement>("[role=grid] [tabindex='0']")?.focus();

/** The app's one date box: a label, the date as "Nov 1, 2026", and a calendar that opens under it. */
export function DateBox({ id, label, date, placeholder, required, disabled, className, modal, open, onOpenChange, children }: {
  id: string; label: string; date: string; placeholder: string; required?: boolean; disabled?: boolean; className?: string;
  modal: boolean; open: boolean; onOpenChange: (open: boolean) => void; children: ReactNode;
}) {
  return <FormField label={label} htmlFor={id} required={required}>
    <Popover modal={modal} open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button id={id} type="button" variant="outline" data-date-box disabled={disabled} aria-labelledby={`${id}-label ${id}`} className={cn("h-11 w-full min-w-0 justify-between border-input bg-transparent font-normal text-base lg:h-10 lg:text-sm", className)}>
          <span className={cn("truncate", !date && "text-muted-foreground")}>{date ? formatDate(date) : placeholder}</span><CalendarDays className="size-4 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent aria-label={`Choose ${label}`} onOpenAutoFocus={event => {
        event.preventDefault();
        focusDay(event.currentTarget as HTMLElement);
      }}>{children}</PopoverContent>
    </Popover>
  </FormField>;
}

/** One date chosen on a calendar. `max` is the last day that can be picked; `clearable` is for filters, where no date means any date. */
export function DatePicker({ id, label, value, onChange, max, clearable, required, disabled, className }: {
  id: string; label: string; value: string; onChange: (value: string) => void; max?: string;
  clearable?: boolean; required?: boolean; disabled?: boolean; className?: string;
}) {
  const [open, setOpen] = useState(false);
  function change(date: string) {
    setOpen(false);
    onChange(date);
  }
  // Modal, so the calendar can scroll and be closed on its own inside a dialog or the phone filter sheet.
  return <DateBox id={id} label={label} date={value} placeholder={clearable ? "Any date" : "Choose a date"} required={required} disabled={disabled} className={className} modal open={open} onOpenChange={setOpen}>
    <RangeCalendar start={value} end={value} openAt={value} max={max} onPick={change} />
    <div className="flex justify-between gap-2 border-t pt-2">
      {clearable && <Button variant="ghost" className="h-11 lg:h-9" disabled={!value} onClick={() => change("")}>Clear date</Button>}
      <Button variant="outline" className="ml-auto h-11 lg:h-9" onClick={() => setOpen(false)}>Done</Button>
    </div>
  </DateBox>;
}
