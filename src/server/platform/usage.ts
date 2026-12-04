import "server-only";
import { hasSameOrigin } from "@/lib/request-origin";
import { validBusinessId } from "@/features/workspaces/context";
import { AI_SCAN_MAX_MONTHLY, parseBusinessUsage } from "@/features/platform/usage-model";
import { parseBilling, parseScannerCredits, validScanPrice } from "@/features/platform/billing-model";
import { getScannerCredits } from "@/server/infrastructure/llama-extract";
import { parseActivity } from "@/features/platform/activity";
import { parseScanReport } from "@/features/platform/scan-health";
import { PlatformAccessError, platformSession } from "./access";

const headers = { "Cache-Control": "private, no-store" };
function failure(error: unknown, fallback: string) {
  const known = error instanceof PlatformAccessError;
  return Response.json({ error: known ? error.message : fallback }, { status: known ? error.status : 503, headers });
}

/** Usage per business (counts, dates and AI scan charges) and the scanner's credit balance for the console. */
export async function getBusinessUsage() {
  try {
    const session = await platformSession();
    const [result, scans, billing, credits] = await Promise.all([session.rpc("platform_business_usage"), session.rpc("platform_scan_report"), session.rpc("platform_ai_billing"), getScannerCredits()]);
    if (result.error) {
      if (result.error.code === "42501") throw new PlatformAccessError("Platform access is required.", 403);
      throw new PlatformAccessError("Usage is not available yet. Apply the usage migration first.", 503);
    }
    // Scan outcomes, charges and credits are optional: usage still loads if they cannot be read, and the console says so.
    return Response.json({ usage: parseBusinessUsage(result.data), scans: scans.error ? null : parseScanReport(scans.data), billing: billing.error ? null : parseBilling(billing.data), credits: parseScannerCredits(credits), generatedAt: new Date().toISOString() }, { headers });
  } catch (error) { return failure(error, "Unable to load usage. Please try again."); }
}

/** Turns AI scanning on or off for a business and sets its monthly limit and price per scan. */
export async function updateBusinessAiScan(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    if (!hasSameOrigin(request)) throw new PlatformAccessError("Request not allowed.", 403);
    const session = await platformSession();
    const { id } = await context.params;
    if (!validBusinessId(id)) throw new PlatformAccessError("Choose a valid business.", 400);
    const raw = await request.text();
    if (raw.length > 1024) throw new PlatformAccessError("Scan settings are too large.", 413);
    let values: unknown;
    try { values = JSON.parse(raw); } catch { throw new PlatformAccessError("Invalid scan settings.", 400); }
    const { enabled, monthlyLimit, priceCents } = (values && typeof values === "object" && !Array.isArray(values) ? values : {}) as Record<string, unknown>;
    if (typeof enabled !== "boolean") throw new PlatformAccessError("Choose whether AI scanning is on.", 400);
    if (typeof monthlyLimit !== "number" || !Number.isInteger(monthlyLimit) || monthlyLimit < 0 || monthlyLimit > AI_SCAN_MAX_MONTHLY) {
      throw new PlatformAccessError(`Choose a monthly limit between 0 and ${AI_SCAN_MAX_MONTHLY}.`, 400);
    }
    if (priceCents !== undefined && !validScanPrice(priceCents)) throw new PlatformAccessError("Choose a price per scan from $0.00 to $10.00.", 400);
    const result = await session.rpc("platform_set_business_ai_scan", { p_business_id: id, p_enabled: enabled, p_monthly_limit: monthlyLimit,
      // Left out, the price stays as it is.
      ...(priceCents === undefined ? {} : { p_price_cents: priceCents }) });
    if (result.error) {
      if (result.error.code === "22023") throw new PlatformAccessError("Check the scan limit and price.", 400);
      if (result.error.code === "P0002") throw new PlatformAccessError("Business not found.", 404);
      if (result.error.code === "42501") throw new PlatformAccessError("Platform access is required.", 403);
      throw result.error;
    }
    return Response.json({ aiScan: result.data }, { headers });
  } catch (error) { return failure(error, "Unable to update AI scanning. Please try again."); }
}

/** A business's activity timeline (who changed what, newest first). */
export async function getBusinessActivity(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const session = await platformSession();
    const { id } = await context.params;
    if (!validBusinessId(id)) throw new PlatformAccessError("Choose a valid business.", 400);
    const result = await session.rpc("platform_business_activity", { p_business_id: id, p_limit: 50 });
    if (result.error) {
      if (result.error.code === "42501") throw new PlatformAccessError("Platform access is required.", 403);
      // PGRST202: the database function does not exist yet (migration not applied).
      if (result.error.code === "PGRST202") throw new PlatformAccessError("Activity is not available yet. Apply the activity migration first.", 503);
      throw new PlatformAccessError("Unable to load activity. Please try again.", 503);
    }
    return Response.json({ events: parseActivity(result.data) }, { headers });
  } catch (error) { return failure(error, "Unable to load activity. Please try again."); }
}
