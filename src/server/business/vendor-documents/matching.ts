import "server-only";
import { receiptAccess, receiptError, receiptScope, receiptSelection } from "@/server/business/vendor-documents/access";
import { filterReceipts } from "@/server/business/vendor-documents/filters";
import { receiptFilters, type PurchaseReceipt } from "@/features/vendor-documents/domain";

const BATCH = 500;
const MOST = 2000;

/** Every completed invoice matching the list's search and filters, on all its pages, for selecting them together. */
export async function GET(request: Request) {
  try {
    const { db, businessId, locationId } = await receiptAccess(request);
    const filters = receiptFilters(new URL(request.url).searchParams);
    if (!filters.search) throw new Error("Search for a vendor or invoice number first.");
    const rows: PurchaseReceipt[] = [];
    for (;;) {
      const scoped = receiptScope(db.from("purchase_receipts").select(receiptSelection, { count: "exact" }), locationId, businessId).is("deleted_at", null).eq("status", "SAVED");
      const { data, count, error } = await filterReceipts(scoped, filters)
        .order("details->>date").order("created_at").order("id").range(rows.length, rows.length + BATCH - 1);
      if (error || !data) throw new Error("Unable to select the invoices. Try again.");
      // A partial selection would give a wrong total, so refuse rather than cut it short.
      if ((count ?? 0) > MOST) throw new Error("Too many invoices match. Choose dates to narrow them down.");
      rows.push(...data as unknown as PurchaseReceipt[]);
      if (rows.length >= (count ?? 0)) break;
      if (!data.length) throw new Error("The invoices changed while loading. Try again.");
    }
    // An invoice saved or deleted between batches moves the rest, so one could be read twice and another missed.
    if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error("The invoices changed while loading. Try again.");
    return Response.json({ rows }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return receiptError(error); }
}
