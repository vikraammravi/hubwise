import "server-only";
import type { receiptFilters } from "@/features/vendor-documents/domain";

type Filterable = Record<"eq" | "gte" | "lte", (column: string, value: string) => unknown> & { or: (filters: string) => unknown };

/** The list's search, category, status and invoice dates, applied the same way wherever invoices are read. */
export function filterReceipts<T>(query: T, { category, status, search, from, to }: ReturnType<typeof receiptFilters>): T {
  let filtered = query;
  const add = (apply: (query: Filterable) => unknown) => { filtered = apply(filtered as Filterable) as T; };
  if (category) add(rows => rows.eq("category", category));
  if (status) add(rows => rows.eq("status", status));
  // Dates are stored as YYYY-MM-DD, which compares correctly as text.
  if (from) add(rows => rows.gte("details->>date", from));
  if (to) add(rows => rows.lte("details->>date", to));
  if (search) {
    // Any spacing matches: names may hold a line break ("PITAMA⏎FOODS") or no space at all ("CadFour").
    const text = search.split(/\s+/).join("*");
    add(rows => rows.or(`details->>vendor.ilike.*${text}*,details->>invoiceNumber.ilike.*${text}*`));
  }
  return filtered;
}
