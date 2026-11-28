"use client";
import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { businessEntryPath } from "@/features/workspaces/business-address";
import type { PlatformBusiness } from "../data";
import { DIRECTORY_LIMIT } from "../lifecycle";
import { BusinessCard, type BusinessActions } from "./BusinessCard";
import { Panel } from "./ConsoleUi";

type Filter = "all" | "active" | "setup" | "attention";
const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "setup", label: "In setup" },
  { value: "attention", label: "Needs attention" },
];

/** The searchable business directory with each business's next setup action. */
export function DirectoryView({ businesses, actions, attentionIds }: { businesses: PlatformBusiness[]; actions: BusinessActions; attentionIds: Set<string> }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    return businesses.filter(business =>
      (!term || business.name.toLowerCase().includes(term) || business.slug.includes(term) || (businessEntryPath(business.slug) ?? "").includes(term))
      && (filter === "all"
        || (filter === "active" && business.status === "active")
        || (filter === "setup" && business.status === "provisioning")
        || (filter === "attention" && attentionIds.has(business.id))));
  }, [businesses, query, filter, attentionIds]);

  return <Panel id="businesses" title="Business directory" description={`${visible.length} of ${businesses.length} businesses`}
    action={<div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
      <div className="relative w-full sm:w-56">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input aria-label="Search businesses" placeholder="Search name or address" value={query} onChange={event => setQuery(event.target.value)} className="h-9 pl-8" />
      </div>
      <div role="group" aria-label="Filter businesses" className="flex rounded-lg bg-muted p-0.5">
        {FILTERS.map(option => <button key={option.value} type="button" aria-pressed={filter === option.value} onClick={() => setFilter(option.value)}
          className={cn("rounded-md px-2.5 py-1 text-xs font-medium transition-colors", filter === option.value ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground")}>{option.label}</button>)}
      </div>
    </div>}>
    {visible.length ? <ul className="divide-y">{visible.map(business => <BusinessCard key={business.id} business={business} actions={actions} />)}</ul>
      : <p className="px-6 py-10 text-center text-sm text-muted-foreground">{businesses.length ? "No businesses match these filters." : "No businesses registered yet."}</p>}
    {businesses.length === DIRECTORY_LIMIT && <p className="border-t px-5 py-3 text-xs text-muted-foreground">Showing the first {DIRECTORY_LIMIT} businesses. Counts reflect this list.</p>}
  </Panel>;
}
