import "server-only";

/** Scanning switched off on purpose: no attempt is made, so nothing is reserved or reported. */
export function requireScanningEnabled() {
  if (process.env.AZURE_DOCUMENT_SCANNING_ENABLED !== "true") throw new Error("AI scanning is temporarily disabled. Manual invoice entry remains available.");
}
export function azureConfig() {
  requireScanningEnabled();
  const endpoint = process.env.AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT;
  const key = process.env.AZURE_DOCUMENT_INTELLIGENCE_KEY;
  if (!endpoint || !key) return misconfigured("Azure scanning is not configured on the server.");
  let url: URL;
  try { url = new URL(endpoint); } catch { return misconfigured("Invalid Azure endpoint configuration."); }
  if (url.protocol !== "https:" || !url.hostname.endsWith(".cognitiveservices.azure.com")) return misconfigured("Invalid Azure endpoint configuration.");
  return { endpoint: url.origin, key };
}
/** The cause goes to the server log; staff only learn that scanning is unavailable. */
function misconfigured(cause: string): never {
  console.error(cause);
  throw new ScanError("not_configured");
}

export type ScanFailureReason = "not_configured" | "key_rejected" | "access_blocked" | "limit_reached" | "service_error" | "file_rejected";
const UNAVAILABLE = "AI scanning is temporarily unavailable. Please enter the details by hand.";
const SCAN_MESSAGES: Record<ScanFailureReason, string> = {
  not_configured: UNAVAILABLE, key_rejected: UNAVAILABLE, access_blocked: UNAVAILABLE, service_error: UNAVAILABLE,
  limit_reached: "AI scanning is busy right now. Please try later or enter the details by hand.",
  file_rejected: "This file could not be scanned. Try a clearer PDF or photo, or enter the details by hand.",
};
/** A scan that Azure did not complete. The message is for staff; the reason is for the superadmin console. */
export class ScanError extends Error {
  constructor(readonly reason: ScanFailureReason) { super(SCAN_MESSAGES[reason]); }
  /** Nothing was sent, or Azure answered and refused before reading the file: the attempt used nothing there. */
  get usedNothing() { return this.reason !== "service_error" && this.reason !== "file_rejected"; }
}
export function azureFailure(status: number): ScanError {
  return new ScanError(status === 401 ? "key_rejected" : status === 403 ? "access_blocked" : status === 429 ? "limit_reached" : status >= 500 || status === 404 ? "service_error" : "file_rejected");
}
/** Network failures and timeouts: Azure may or may not have started, so nothing is assumed about usage. */
async function azureFetch(url: string | URL, init: RequestInit): Promise<Response> {
  try { return await fetch(url, init); } catch { throw new ScanError("service_error"); }
}

export async function readDocumentScan(operationUrl: string) {
  const { endpoint, key } = azureConfig();
  const operation = new URL(operationUrl);
  if (operation.origin !== endpoint || !operation.pathname.startsWith("/documentintelligence/documentModels/")) throw new Error("Invalid scan operation.");
  const response = await azureFetch(operation, { headers: { "Ocp-Apim-Subscription-Key": key }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw azureFailure(response.status);
  try { return await response.json(); } catch { throw new ScanError("service_error"); }
}

export async function startDocumentScan(endpoint: string, key: string, model: string, file: Blob) {
  const response = await azureFetch(`${endpoint}/documentintelligence/documentModels/${model}:analyze?api-version=2024-11-30&pages=1-2`, { method: "POST", headers: { "Ocp-Apim-Subscription-Key": key, "Content-Type": "application/octet-stream" }, body: await file.arrayBuffer(), redirect: "error", signal: AbortSignal.timeout(20000) });
  // Not found when starting means the address or model in the settings is wrong.
  if (!response.ok) throw response.status === 404 ? new ScanError("not_configured") : azureFailure(response.status);
  const location = response.headers.get("operation-location");
  if (!location || !URL.canParse(location) || new URL(location).origin !== endpoint) throw new ScanError("service_error");
  return location;
}
