import { Eye } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Stays in view while the list scrolls, above the phone menu: how many invoices are ticked, what they come to, and Preview. */
export function SelectionBar({ count, total, note, disabled, selecting, onSelectAll, onClear, onPreview }: {
  count: number; total: string; note: string; disabled: boolean; selecting: boolean;
  onSelectAll: () => void; onClear: () => void; onPreview: () => void;
}) {
  return <div role="group" aria-label="Selected invoices" className="sticky bottom-24 z-10 flex flex-wrap items-center justify-between gap-2 rounded-2xl border bg-background p-3 shadow-md lg:bottom-4">
    <div role="status" className="min-w-0 text-sm"><p className="font-medium">{count ? `${count} selected · ${total}` : "Tick invoices to preview them together"}</p>{note && <p className="text-xs text-muted-foreground">{note}</p>}</div>
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" className="min-h-11 lg:min-h-9" disabled={disabled || selecting} onClick={onSelectAll}>{selecting ? "Selecting…" : "Select All"}</Button>
      {count > 0 && <Button variant="outline" className="min-h-11 lg:min-h-9" disabled={selecting} onClick={onClear}>Clear</Button>}
      <Button className="min-h-11 lg:min-h-9" disabled={!count || selecting} onClick={onPreview}><Eye className="size-4" />Preview</Button>
    </div>
  </div>;
}
