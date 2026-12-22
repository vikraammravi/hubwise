import "server-only";
import { receiptAccess, receiptError, receiptScope, receiptSelection } from "@/server/business/vendor-documents/access";
import { receiptPeriod, type PurchaseReceipt } from "@/features/vendor-documents/domain";

const BATCH = 500;
const MOST = 2000;

/** Every invoice, draft or completed, whose invoice date is within ?from=…&to=… (both days included), oldest first. */
export async function GET(request: Request) {
  try {
    const { db, businessId, locationId } = await receiptAccess(request);
    const { from, to } = receiptPeriod(new URL(request.url).searchParams);
    const rows: PurchaseReceipt[] = [];
    for (;;) {
      // Dates are stored as YYYY-MM-DD, which compares correctly as text.
      const { data, count, error } = await receiptScope(db.from("purchase_receipts").select(receiptSelection, { count: "exact" }), locationId, businessId)
        .is("deleted_at", null).gte("details->>date", from).lte("details->>date", to)
        .order("details->>date").order("created_at").order("id").range(rows.length, rows.length + BATCH - 1);
      if (error || !data) throw new Error("Unable to load the invoices for these dates. Try again.");
      // A partial list would give wrong totals, so refuse rather than cut it short.
      if ((count ?? 0) > MOST) throw new Error("There are too many invoices in these dates. Choose a shorter period.");
      rows.push(...data as unknown as PurchaseReceipt[]);
      if (rows.length >= (count ?? 0)) break;
      if (!data.length) throw new Error("The invoices changed while loading. Try again.");
    }
    // An invoice saved or deleted between batches moves the rest, so one could be read twice and another missed.
    if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error("The invoices changed while loading. Try again.");
    return Response.json({ rows }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return receiptError(error); }
}
