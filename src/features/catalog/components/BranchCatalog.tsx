"use client";
import { Card, CardContent } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { EmptyState } from "@/components/shared/EmptyState";
import { LoadingState } from "@/components/shared/Spinner";
import { cn } from "@/lib/utils";
import { formatMoney } from "@/lib/format";
import { CatalogFilters } from "@/features/catalog/components/CatalogFilters";
import { useCatalogFilters } from "@/features/catalog/hooks/useCatalogFilters";
import type { useBranchItems } from "@/features/catalog/hooks/useBranchItems";
import { catalogCategory } from "@/features/catalog/domain";
import type { CatalogItem } from "@/lib/supabase/types";

/** The branch's own list: which catalog items its Place Order page shows. Messages sit in the item's row, in view of the tap. */
export function BranchCatalog({ items, branchItems, quantities, loading }: {
  items: CatalogItem[] | null; branchItems: ReturnType<typeof useBranchItems>; quantities: Record<string, number>; loading: boolean;
}) {
  const filters = useCatalogFilters(items);
  const { hidden, saving, failed, toggle } = branchItems;

  if (loading) return <LoadingState label="Loading catalog…" />;
  if (!items || !hidden) return null; // The page already says what could not be loaded.
  if (!items.length) return <EmptyState title="No items in the catalog yet" body="Items appear here when the central kitchen adds them." />;
  const rows = filters.filtered ?? [];
  const groups = [...new Set(rows.map(item => catalogCategory(item.category)))];
  const on = items.filter(item => !hidden.has(item.id)).length;
  return <div className="space-y-4">
    <p className="text-sm text-muted-foreground">Turn off items your branch doesn’t order. They leave your Order list until you turn them back on. Other branches aren’t affected.</p>
    <CatalogFilters id="branch-catalog" search={filters.search} category={filters.category} categories={filters.categories} onSearch={filters.setSearch} onCategory={filters.setCategory} />
    <p role="status" className="text-sm font-medium">{on} of {items.length} items on</p>
    {!rows.length && <p className="py-6 text-center text-sm font-medium">No products match these filters</p>}
    <div className="grid items-start gap-4 lg:grid-cols-2">
      {groups.map(group => <Card key={group} size="sm"><CardContent>
        <h2 className="pb-1 text-sm font-semibold text-forest">{group}</h2>
        <ul className="divide-y">
          {rows.filter(item => catalogCategory(item.category) === group).map(item => {
            const shown = !hidden.has(item.id);
            return <li key={item.id}>
              <label className="flex min-h-14 cursor-pointer items-center justify-between gap-3 py-2">
                <span className={cn("min-w-0", !shown && "text-muted-foreground")}>
                  <span className="block font-medium break-words">{item.name}</span>
                  <span className="block text-xs text-muted-foreground">{formatMoney(item.default_price)} / {item.unit_type}{!shown && " · Off"}</span>
                  {!shown && quantities[item.id] > 0 && <span role="status" className="block text-xs font-medium text-foreground">{quantities[item.id]} taken out of the order you’re making</span>}
                </span>
                <Switch aria-label={`Show ${item.name} in Place Order`} checked={shown} aria-busy={saving.has(item.id)} className={cn(saving.has(item.id) && "opacity-60")} onCheckedChange={value => void toggle(item.id, value)} />
              </label>
              {failed.has(item.id) && <p role="alert" className="pb-2 text-xs font-medium text-[#DC2626]">Not saved, so it is still {shown ? "on" : "off"}. Check your connection and try again.</p>}
            </li>;
          })}
        </ul>
      </CardContent></Card>)}
    </div>
  </div>;
}
