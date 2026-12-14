"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export type DateRange = { start: string; end: string };
export const ALL_DATES: DateRange = { start: "", end: "" };

// While a year is being typed the browser reports years like 0002, and it accepts years longer than four digits.
const complete = (date: string) => /^[2-9]\d{3}-/.test(date);

/** The dates to filter by: a date without a full year is not used yet. */
export function completeRange({ start, end }: DateRange): DateRange {
  return { start: complete(start) ? start : "", end: complete(end) ? end : "" };
}
/** What is wrong with the chosen dates, if anything. */
export function rangeProblem(range: DateRange): string | null {
  if ([range.start, range.end].some(date => date && !complete(date))) return "Enter the full year, such as 2026.";
  return range.start && range.end && range.start > range.end ? "End Date is before Start Date." : null;
}

/** Start Date and End Date fields for a FilterBar. Both days are included, and either can be left empty. */
export function DateRangeFilter({ id, value, onChange }: { id: string; value: DateRange; onChange: (value: DateRange) => void }) {
  const problem = rangeProblem(value);
  const problemId = `${id}-problem`;
  const field = (key: keyof DateRange, label: string, invalid: boolean) => <>
    <Label htmlFor={`${id}-${key}`}>{label}</Label>
    <Input id={`${id}-${key}`} type="date" max="9999-12-31" className="h-10 min-w-0" value={value[key]} aria-invalid={invalid || undefined} aria-describedby={invalid ? problemId : undefined} onChange={event => onChange({ ...value, [key]: event.target.value })} />
  </>;
  const startIncomplete = !!value.start && !complete(value.start);
  return <>
    <div className="space-y-1.5 self-start">{field("start", "Start Date", startIncomplete)}</div>
    <div className="space-y-1.5 self-start">
      {field("end", "End Date", !!problem && (!startIncomplete || (!!value.end && !complete(value.end))))}
      {problem && <p id={problemId} role="status" className="text-xs text-[#DC2626]">{problem}</p>}
    </div>
  </>;
}
