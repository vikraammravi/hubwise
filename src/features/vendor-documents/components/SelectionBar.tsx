import { Eye } from "lucide-react";
import { Button } from "@/components/ui/button";

// The hint and the bar take turns in one place, at one height, so the search box below never moves while typing.
const frame = "flex flex-wrap items-center justify-between gap-2 rounded-2xl border bg-background p-3 text-sm lg:min-h-[3.875rem]";

export function SelectionHint() {
  return <p className={`${frame} text-muted-foreground`}>To combine invoices, search for a vendor, then tick the ones you want and choose Preview.</p>;
}

/** Sits above the filters and stays in view while the list scrolls: how many invoices are ticked, what they come to, and Preview. */
export function SelectionBar({ count, total, note, disabled, selecting, onSelectAll, onClear, onPreview }: {
  count: number; total: string; note: string; disabled: boolean; selecting: boolean;
  onSelectAll: () => void; onClear: () => void; onPreview: () => void;
}) {
  return <div role="group" aria-label="Selected invoices" className={`${frame} shadow-md lg:sticky lg:top-16 lg:z-10`}>
    <div role="status" className="min-w-0"><p className="font-medium">{count ? `${count} selected · ${total}` : "Tick invoices to preview them together"}</p>{note && <p className="text-xs text-muted-foreground">{note}</p>}</div>
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" className="min-h-11 lg:min-h-9" disabled={disabled || selecting} onClick={onSelectAll}>{selecting ? "Selecting…" : "Select All"}</Button>
      {count > 0 && <Button variant="outline" className="min-h-11 lg:min-h-9" disabled={selecting} onClick={onClear}>Clear</Button>}
      <Button className="min-h-11 lg:min-h-9" disabled={!count || selecting} onClick={onPreview}><Eye className="size-4" />Preview</Button>
    </div>
  </div>;
}
