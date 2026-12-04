import "server-only";
import { businessWorkspacesEnabled } from "@/features/workspaces/context";
import { readDocumentScan, requireScanningEnabled, ScanError, scannerConfig, startDocumentScan, type ScanResult } from "@/server/infrastructure/llama-extract";
import { finishScan, scanErrorResponse } from "@/server/business/vendor-documents/scan-outcome";
import { receiptAccess, receiptError, receiptSelection, receiptScope } from "@/server/business/vendor-documents/access";
import { expenseCategories, extractReceipt, receiptWarnings, validReceiptDetails } from "@/features/vendor-documents/domain";
type Context = { params: Promise<{ id: string }> };
const validId = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

/** How long a scan may go without a usable answer before it is released for hand entry or a rescan. */
const REFUSED_GRACE = 120000;
const UNANSWERED_GRACE = 600000;
/** One failed check is never enough to give up: the second, a moment later, must fail too. */
async function readScanTwice(operationUrl: string) {
  try { return await readDocumentScan(operationUrl); }
  catch (error) {
    if (!(error instanceof ScanError)) throw error;
    await new Promise(resolve => setTimeout(resolve, 1000));
    return readDocumentScan(operationUrl);
  }
}
/** Only the fields staff need: never file paths, scanner jobs or counters. */
function receiptResponse(row: Record<string, unknown>) {
  const receipt = Object.fromEntries(receiptSelection.split(",").map(field => [field, row[field]]));
  return Response.json({ receipt }, { headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: Request, context: Context) {
  try {
    const { db, businessId, locationId } = await receiptAccess(request);
    const { id } = await context.params;
    if (!validId(id)) throw new Error("Invalid receipt.");
    const { data: row, error } = await receiptScope(db.from("purchase_receipts").select("*"), locationId, businessId).eq("id", id).is("deleted_at", null).single();
    if (error || !row) throw new Error("Receipt not found.");
    if (new URL(request.url).searchParams.get("original") === "1") {
      const { data, error: fileError } = await db.storage.from("purchase-receipts").createSignedUrl(row.file_path, 120);
      if (fileError || !data) throw new Error("Unable to open original receipt.");
      return new Response(null, { status: 307, headers: { Location: data.signedUrl, "Cache-Control": "no-store" } });
    }
    if (row.scan_status === "RUNNING" && row.operation_url) {
      const attempt = { db, businessId, locationId, id, startedAt: row.scan_started_at };
      const age = Date.now() - new Date(row.scan_started_at).getTime();
      let result: ScanResult;
      try { result = await (age > REFUSED_GRACE ? readScanTwice : readDocumentScan)(row.operation_url); }
      catch (error) {
        // The scanner is not answering for this scan, or scanning was switched off while it ran. Once it is old
        // enough and two checks in a row failed, release it, so the receipt never stays "Scanning" (and locked) for
        // good; until then keep waiting. The receipt itself always opens.
        const refused = error instanceof ScanError && (error.reason === "key_rejected" || error.reason === "access_blocked" || error.reason === "not_configured");
        if (age > UNANSWERED_GRACE || (refused && age > REFUSED_GRACE)) {
          if (await finishScan({ ...attempt, reason: error instanceof ScanError ? error.reason : "interrupted" })) row.scan_status = "FAILED";
        }
        return receiptResponse(row);
      }
      let update: Record<string, unknown> | null = null;
      if (result.status === "succeeded") {
        const extracted = extractReceipt(result.result);
        update = { details: extracted.details, warnings: extracted.warnings, scan_status: "SUCCEEDED", status: "DRAFT", operation_url: null, updated_at: new Date().toISOString() };
      } else if (result.status === "failed" || age > 3600000) {
        if (await finishScan({ ...attempt, reason: result.status === "failed" ? "file_rejected" : "service_error" })) row.scan_status = "FAILED";
      }
      if (update) {
        const { data: updated, error: updateError } = await receiptScope(db.from("purchase_receipts").update(update), locationId, businessId).eq("id", id).eq("operation_url", row.operation_url).select(receiptSelection).maybeSingle();
        if (updateError) throw new Error("Unable to store scan results. Try refreshing.");
        if (updated) {
          await finishScan({ ...attempt, succeeded: true });
          return Response.json({ receipt: updated }, { headers: { "Cache-Control": "no-store" } });
        }
      }
    } else if (row.scan_status === "RUNNING" && new Date(row.scan_started_at).getTime() < Date.now() - 60000) {
      if (await finishScan({ db, businessId, locationId, id, startedAt: row.scan_started_at, reason: "interrupted", unsentOnly: true })) row.scan_status = "FAILED";
    }
    return receiptResponse(row);
  } catch (error) { return receiptError(error); }
}

export async function POST(request: Request, context: Context) {
  let failScan: ((error: unknown) => Promise<{ refunded: boolean }>) | undefined;
  try {
    const { db, user, businessId, locationId } = await receiptAccess(request);
    const { id } = await context.params;
    if (!validId(id)) throw new Error("Invalid receipt.");
    requireScanningEnabled();
    const { data: row, error } = await receiptScope(db.from("purchase_receipts").select("file_path,model"), locationId, businessId).eq("id", id).is("deleted_at", null).single();
    if (error || !row) throw new Error("Receipt not found.");
    const { data: allowed, error: quotaError } = await db.rpc(businessWorkspacesEnabled() ? "reserve_receipt_scan_for_business" : "reserve_receipt_scan", { ...(businessWorkspacesEnabled() ? { p_business_id: businessId } : {}), p_receipt_id: id, p_user_id: user.id });
    if (quotaError) throw new Error("Scan limits are not configured. Apply the receipt migration.");
    if (!allowed) return Response.json({ error: "Scan limit reached or another scan is running. AI scanning may be off for this business, its monthly limit reached, or the daily limit of 10 per user reached. Manual entry remains available." }, { status: 429 });
    // Pin this attempt by its start time, so a late failure can never close someone's newer attempt.
    const { data: reserved } = await receiptScope(db.from("purchase_receipts").select("scan_started_at"), locationId, businessId).eq("id", id).maybeSingle();
    const startedAt: string | null = reserved?.scan_started_at ?? null;
    let sentToScanner = false;
    failScan = async error => {
      // The allowance is given back only when this attempt certainly used no scanner credits (and within the
      // database's daily cap).
      const refund = !sentToScanner || (error instanceof ScanError && error.usedNothing);
      const closed = await finishScan({ db, businessId, locationId, id, startedAt, reason: error instanceof ScanError ? error.reason : "interrupted", refundUser: refund ? user.id : null });
      return { refunded: closed === "refunded" };
    };
    // After reserving, so a broken setting is recorded as an attempt and reaches the console.
    const { key } = scannerConfig();
    const { data: file, error: downloadError } = await db.storage.from("purchase-receipts").download(row.file_path);
    if (downloadError || !file) throw new Error("Unable to read original receipt.");
    sentToScanner = true;
    const location = await startDocumentScan(key, file, row.model === "prebuilt-receipt" ? "receipt" : "invoice");
    // Only this attempt, and only while it is still running, may track this operation.
    let tracking = receiptScope(db.from("purchase_receipts").update({ operation_url: location }), locationId, businessId).eq("id", id).eq("scan_status", "RUNNING");
    if (startedAt) tracking = tracking.eq("scan_started_at", startedAt);
    const { data: tracked, error: updateError } = await tracking.select("id").maybeSingle();
    if (updateError || !tracked) throw new Error("Unable to track scan. This attempt has counted toward the limit.");
    return Response.json({ started: true }, { status: 202 });
  } catch (error) {
    const outcome = await failScan?.(error);
    return error instanceof ScanError ? scanErrorResponse(error, outcome?.refunded === true) : receiptError(error);
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    const { db, businessId, locationId } = await receiptAccess(request);
    const { id } = await context.params;
    if (!validId(id)) throw new Error("Invalid receipt.");
    const body = await request.json();
    if (!validReceiptDetails(body.details) || !expenseCategories.includes(body.category)) throw new Error("Check the receipt details and category.");
    const missing = receiptWarnings(body.details).filter(w => w.startsWith("Enter"));
    if (missing.length) throw new Error(missing.join(" "));
    if (body.reviewed !== true) throw new Error("Confirm that you reviewed the original receipt.");
    const { data, error } = await receiptScope(db.from("purchase_receipts").update({ details: body.details, category: body.category, status: "SAVED", updated_at: new Date().toISOString() }), locationId, businessId).eq("id", id).is("deleted_at", null).neq("scan_status", "RUNNING").select(receiptSelection).single();
    if (error || !data) throw new Error("Unable to save. Wait for any running scan, then retry.");
    return Response.json({ receipt: data });
  } catch (error) { return receiptError(error); }
}

export async function DELETE(request: Request, context: Context) {
  try {
    const { db, businessId, locationId } = await receiptAccess(request);
    const { id } = await context.params;
    if (!validId(id)) throw new Error("Invalid receipt.");
    const now = new Date().toISOString();
    const { data, error } = await receiptScope(db.from("purchase_receipts").update({ deleted_at: now, updated_at: now }), locationId, businessId)
      .eq("id", id).is("deleted_at", null).neq("scan_status", "RUNNING")
      .select("id").single();
    if (error || !data) throw new Error("Unable to delete invoice. Wait for any running scan, then retry.");
    return Response.json({ deleted: true });
  } catch (error) { return receiptError(error); }
}
