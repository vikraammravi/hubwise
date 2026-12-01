import "server-only";
import type { createSupabaseAdmin } from "@/lib/supabase/admin";
import type { ScanError, ScanFailureReason } from "@/server/infrastructure/azure-document-intelligence";
import { receiptScope } from "@/server/business/vendor-documents/access";

type FinishScan = {
  db: ReturnType<typeof createSupabaseAdmin>; businessId: string | null; locationId: string | null; id: string; startedAt: string | null | undefined;
  succeeded?: boolean; reason?: ScanFailureReason | "interrupted"; refundUser?: string | null;
  /** Stale-scan cleanup: leave a scan that Azure has accepted alone. */
  unsentOnly?: boolean;
};

/**
 * Closes one scan attempt. The database sets a failed status, records the outcome for the superadmin
 * console and gives the allowance back, all at once and only once per attempt. If it cannot (no
 * workspace, or the change is not installed yet), a failed scan is still released so the receipt does
 * not stay "Scanning"; nothing is given back in that case.
 */
export async function finishScan({ db, businessId, locationId, id, startedAt, succeeded = false, reason, refundUser = null, unsentOnly = false }: FinishScan): Promise<"refunded" | "recorded" | "released" | null> {
  if (!succeeded) console.error("Receipt scan failed:", reason);
  if (businessId && startedAt) {
    try {
      const { data, error } = await db.rpc("finish_receipt_scan", {
        p_business_id: businessId, p_receipt_id: id, p_started_at: startedAt, p_succeeded: succeeded, p_reason: succeeded ? null : reason ?? null, p_refund_user: refundUser, p_unsent_only: unsentOnly,
      });
      if (!error) return data === "refunded" || data === "recorded" ? data : null;
      console.error("Scan outcome was not recorded:", error.code);
    } catch { console.error("Scan outcome was not recorded."); }
  }
  // Reporting never blocks a successful scan.
  if (succeeded) return null;
  let release = receiptScope(db.from("purchase_receipts").update({ scan_status: "FAILED", operation_url: null }), locationId, businessId).eq("id", id).eq("scan_status", "RUNNING");
  // Pinned to this attempt, so a newer one is never closed.
  if (startedAt) release = release.eq("scan_started_at", startedAt);
  if (unsentOnly) release = release.is("operation_url", null);
  const { data, error } = await release.select("id").maybeSingle();
  return error || !data ? null : "released";
}

/** What staff see: what to do next, never server or key details. */
export function scanErrorResponse(error: ScanError, refunded: boolean) {
  const unavailable = error.reason !== "file_rejected";
  return Response.json({ error: refunded ? `${error.message} This try did not use your allowance.` : error.message },
    { status: unavailable ? 503 : 400, headers: { "Cache-Control": "no-store" } });
}
