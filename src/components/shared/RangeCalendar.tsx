"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { addDays, addMonths, businessDateKey, monthWeeks } from "@/lib/date-range";
import { cn } from "@/lib/utils";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const text = (date: string, options: Intl.DateTimeFormatOptions) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...options });
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
const KEY_MOVES: Record<string, (date: string) => string> = {
  ArrowLeft: date => addDays(date, -1),
  ArrowRight: date => addDays(date, 1),
  ArrowUp: date => addDays(date, -7),
  ArrowDown: date => addDays(date, 7),
  Home: date => addDays(date, -weekday(date)),
  End: date => addDays(date, 6 - weekday(date)),
  PageUp: date => addMonths(date, -1),
  PageDown: date => addMonths(date, 1),
};

/** One month at a time, with the days from `start` to `end` highlighted. Days before `min` or after `max` cannot be picked. */
export function RangeCalendar({ start, end, openAt, min, max, onPick }: {
  start: string; end: string; openAt?: string; min?: string; max?: string; onPick: (date: string) => void;
}) {
  const today = businessDateKey(new Date());
  // The day that Tab reaches; its month is the one shown.
  const [active, setActive] = useState(openAt || today);
  const grid = useRef<HTMLTableElement>(null);
  const movedByKey = useRef(false);
  useEffect(() => {
    if (!movedByKey.current) return;
    movedByKey.current = false;
    grid.current?.querySelector<HTMLElement>("[tabindex='0']")?.focus();
  }, [active]);
  function handleKey(event: KeyboardEvent) {
    const move = KEY_MOVES[event.key];
    if (!move) return;
    event.preventDefault();
    const next = move(active);
    if (next === active) return;
    movedByKey.current = true;
    setActive(next);
  }
  const isBlocked = (date: string) => (!!min && date < min) || (!!max && date > max);
  function pick(date: string) {
    if (isBlocked(date)) return;
    setActive(date);
    onPick(date);
  }
  const turn = (label: string, months: number, Icon: typeof ChevronLeft) =>
    <Button variant="ghost" size="icon" className="size-11 lg:size-8" aria-label={label} onClick={() => setActive(addMonths(active, months))}><Icon className="size-4" /></Button>;
  const month = text(active, { month: "long", year: "numeric" });
  return <div>
    <div className="flex items-center justify-between">
      <div className="flex">{turn("Previous year", -12, ChevronsLeft)}{turn("Previous month", -1, ChevronLeft)}</div>
      <p aria-live="polite" className="whitespace-nowrap font-medium">{month}</p>
      <div className="flex">{turn("Next month", 1, ChevronRight)}{turn("Next year", 12, ChevronsRight)}</div>
    </div>
    {/* Room for six weeks, so the buttons below stay in place from month to month. */}
    <div className="min-h-[300px] lg:min-h-[244px]">
      <table ref={grid} role="grid" aria-label={month} className="border-separate border-spacing-x-0 border-spacing-y-0.5" onKeyDown={handleKey}>
        <thead><tr>{WEEKDAYS.map(day => <th key={day} scope="col" aria-label={day} className="h-6 text-xs font-normal text-muted-foreground">{day.slice(0, 2)}</th>)}</tr></thead>
        <tbody>{monthWeeks(active).map((week, row) => <tr key={row}>{week.map((date, column) => {
          if (!date) return <td key={column} />;
          const edge = date === start || date === end;
          const inside = !!start && !!end && date >= start && date <= end;
          const blocked = isBlocked(date);
          return <td key={column} role="gridcell" aria-selected={edge || inside} className={cn("p-0", inside && "bg-accent", inside && date === start && "rounded-l-lg", inside && date === end && "rounded-r-lg")}>
            <button type="button" tabIndex={date === active ? 0 : -1} aria-disabled={blocked || undefined} aria-pressed={edge || inside} aria-current={date === today ? "date" : undefined}
              aria-label={text(date, { weekday: "long", month: "long", day: "numeric", year: "numeric" })} onClick={() => pick(date)}
              className={cn("flex size-11 items-center justify-center rounded-lg text-base tabular-nums outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 lg:size-9 lg:text-sm",
                date === today && "font-semibold underline underline-offset-4", edge && "bg-forest font-semibold text-white hover:bg-forest", blocked && "cursor-not-allowed text-muted-foreground/50 hover:bg-transparent")}>
              {Number(date.slice(8))}
            </button>
          </td>;
        })}</tr>)}</tbody>
      </table>
    </div>
  </div>;
}
