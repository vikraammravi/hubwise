import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** A titled card section used across the console (Overview, directory, usage, business page). */
export function Panel({ title, description, action, children, id, className }: { title: string; description?: string; action?: ReactNode; children: ReactNode; id?: string; className?: string }) {
  return <section aria-label={title} id={id} className={cn("overflow-hidden rounded-xl border bg-card shadow-xs", className)}>
    <header className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 sm:px-5">
      <div className="min-w-0">
        <h2 className="text-sm font-semibold">{title}</h2>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </div>
      {action}
    </header>
    {children}
  </section>;
}

/** A single headline number with an optional hint. */
export function StatTile({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return <div className="rounded-xl border bg-card p-4 shadow-xs">
    <p className="text-xs font-medium text-muted-foreground">{label}</p>
    <p className="mt-1.5 text-2xl font-semibold tabular-nums tracking-tight">{value}</p>
    {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
  </div>;
}

/** A business name that opens its console page; plain text when no handler is given. */
export function BusinessName({ name, onOpen, className }: { name: string; onOpen?: () => void; className?: string }) {
  if (!onOpen) return <span className={className}>{name}</span>;
  return <button type="button" onClick={onOpen}
    className={cn("truncate rounded text-left hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50", className)}>{name}</button>;
}
