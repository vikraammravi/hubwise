import "server-only";

/** LlamaIndex (LlamaCloud) Extract: reads a receipt into structured fields. The only AI scanner. */
export const LLAMA_API = "https://api.cloud.llamaindex.ai";
/** Job ids seen so far are "ext-" and lowercase letters and digits; a little wider in case that changes. */
const JOB_PATH = /^\/api\/v2\/extract\/ext-[A-Za-z0-9_-]{8,64}$/;
const FILE_ID = /^[A-Za-z0-9_-]{8,64}$/;
/** At most two pages are read, so one scan costs at most 2 × 8 credits on the cost-effective tier. */
export const SCAN_MAX_PAGES = 2;

/** Scanning switched off on purpose: no attempt is made, so nothing is reserved or reported. */
export function requireScanningEnabled() {
  if (process.env.AI_SCANNING_ENABLED !== "true") throw new Error("AI scanning is temporarily disabled. Manual invoice entry remains available.");
}
export function scannerConfig() {
  requireScanningEnabled();
  const key = process.env.LLAMA_CLOUD_API_KEY?.trim();
  if (!key) return misconfigured("LlamaIndex scanning is not configured on the server.");
  if (!/^llx-[A-Za-z0-9_-]{10,}$/.test(key)) return misconfigured("Invalid LlamaIndex key configuration.");
  return { key };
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
/** A scan the scanner did not complete. The message is for staff; the reason is for the superadmin console. */
export class ScanError extends Error {
  constructor(readonly reason: ScanFailureReason) { super(SCAN_MESSAGES[reason]); }
  /** Nothing was sent, or the scanner refused before reading the file: the attempt used no credits. */
  get usedNothing() { return this.reason !== "service_error" && this.reason !== "file_rejected"; }
}
/** 402 is how a used-up credit balance is expected to show; it is treated like a rate limit. */
export function scannerFailure(status: number): ScanError {
  return new ScanError(status === 401 ? "key_rejected" : status === 403 ? "access_blocked" : status === 402 || status === 429 ? "limit_reached" : status >= 500 || status === 404 ? "service_error" : "file_rejected");
}
/** Network failures and timeouts: the scanner may or may not have started, so nothing is assumed about usage. */
async function scannerFetch(url: string, init: RequestInit): Promise<Response> {
  try { return await fetch(url, { ...init, redirect: "error", cache: "no-store" }); } catch { throw new ScanError("service_error"); }
}
async function json(response: Response) {
  try { return await response.json() as Record<string, unknown>; } catch { throw new ScanError("service_error"); }
}
const auth = (key: string) => ({ Authorization: `Bearer ${key}` });

/** The fields asked for. Descriptions steer the model; amounts are plain numbers. */
export const RECEIPT_SCHEMA = {
  type: "object",
  properties: {
    vendor: { type: "string", description: "Name of the supplier or store that issued the document" },
    invoiceNumber: { type: "string", description: "Invoice, bill or receipt number" },
    date: { type: "string", description: "Invoice or purchase date, formatted YYYY-MM-DD" },
    currency: { type: "string", description: "Three-letter ISO currency code, such as CAD" },
    subtotal: { type: "number", description: "Amount before tax" },
    tax: { type: "number", description: "Total tax amount" },
    total: { type: "number", description: "Grand total payable" },
    items: { type: "array", description: "Every product or service line", items: { type: "object", properties: {
      description: { type: "string" }, quantity: { type: "number" }, unitPrice: { type: "number" }, amount: { type: "number", description: "Line total" },
    } } },
  },
} as const;

/** Uploads the file and starts an extraction. Returns the job's address, which is stored to read the result later. */
export async function startDocumentScan(key: string, file: Blob, kind: "invoice" | "receipt") {
  const form = new FormData();
  form.append("file", file, file.type === "application/pdf" ? "document.pdf" : file.type === "image/png" ? "document.png" : "document.jpg");
  form.append("purpose", "extract");
  const uploaded = await scannerFetch(`${LLAMA_API}/api/v1/beta/files`, { method: "POST", headers: auth(key), body: form, signal: AbortSignal.timeout(20000) });
  // Uploading uses no credits, but a file refused here (wrong type, too large) is treated as unreadable like before.
  if (!uploaded.ok) throw scannerFailure(uploaded.status === 404 ? 500 : uploaded.status);
  const fileId = (await json(uploaded)).id;
  if (typeof fileId !== "string" || !fileId) throw new ScanError("service_error");
  const started = await scannerFetch(`${LLAMA_API}/api/v2/extract`, {
    method: "POST", headers: { ...auth(key), "Content-Type": "application/json" }, signal: AbortSignal.timeout(20000),
    body: JSON.stringify({ file_input: fileId, configuration: {
      tier: "cost_effective", max_pages: SCAN_MAX_PAGES, data_schema: RECEIPT_SCHEMA,
      system_prompt: kind === "invoice" ? "This is a supplier invoice for a restaurant or store." : "This is a purchase receipt or bill for a restaurant or store.",
    } }),
  });
  if (!started.ok) {
    // The file is already accepted, so a 4xx here means our request no longer matches the API (schema, tier,
    // settings), not a bad photo: report it as a scanner problem so the console raises it, and refund it.
    console.error("LlamaIndex refused the extraction request:", started.status);
    void deleteUploadedFile(key, fileId);
    throw started.status >= 400 && started.status < 500 && ![401, 402, 403, 429].includes(started.status) ? new ScanError("not_configured") : scannerFailure(started.status);
  }
  const jobId = (await json(started)).id;
  const location = typeof jobId === "string" ? `${LLAMA_API}/api/v2/extract/${jobId}` : "";
  if (!validJobUrl(location)) throw new ScanError("service_error");
  return location;
}
function validJobUrl(value: string) {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.origin === LLAMA_API && JOB_PATH.test(url.pathname) && !url.search;
}

export type ScanResult = { status: "running" } | { status: "failed" } | { status: "succeeded"; result: unknown };
/** Reads a started extraction. A stored address that is not a LlamaIndex job (an old Azure scan) is never contacted. */
export async function readDocumentScan(jobUrl: string): Promise<ScanResult> {
  const { key } = scannerConfig();
  if (!validJobUrl(jobUrl)) throw new ScanError("not_configured");
  const response = await scannerFetch(jobUrl, { headers: { ...auth(key), accept: "application/json" }, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw scannerFailure(response.status);
  const job = await json(response);
  const done = job.status === "COMPLETED" || job.status === "FAILED" || job.status === "CANCELLED";
  // The copy of the receipt is not kept at LlamaIndex once the job is over (it would otherwise expire in a few days).
  if (done) await deleteUploadedFile(key, job.file_input);
  if (job.status === "COMPLETED") return { status: "succeeded", result: job.extract_result ?? {} };
  if (done) return { status: "failed" };
  return { status: "running" };
}

/** Best effort: a failure here never affects the scan. */
async function deleteUploadedFile(key: string, fileId: unknown) {
  if (typeof fileId !== "string" || !FILE_ID.test(fileId)) return;
  try { await fetch(`${LLAMA_API}/api/v1/beta/files/${fileId}`, { method: "DELETE", headers: auth(key), redirect: "error", cache: "no-store", signal: AbortSignal.timeout(5000) }); }
  catch { /* the upload expires on its own */ }
}

export type ScannerCredits = { granted: number; remaining: number; resetsAt: string | null; plan: string };
/**
 * The account's credit balance for the console. Uses the endpoint the LlamaIndex dashboard itself uses
 * (not in their public API reference), so any change there shows as "could not be loaded", never an error.
 */
let creditsCache: { at: number; key: string; value: ScannerCredits | null } | null = null;
const CREDITS_CACHE_MS = 60000;
export async function getScannerCredits(): Promise<ScannerCredits | null> {
  const key = process.env.LLAMA_CLOUD_API_KEY?.trim();
  if (!key || !/^llx-[A-Za-z0-9_-]{10,}$/.test(key)) return null;
  if (creditsCache && creditsCache.key === key && Date.now() - creditsCache.at < CREDITS_CACHE_MS) return creditsCache.value;
  const value = await readScannerCredits(key);
  creditsCache = { at: Date.now(), key, value };
  return value;
}
/** Both requests share one 3-second budget, so the console never waits long for them. */
async function readScannerCredits(key: string): Promise<ScannerCredits | null> {
  const signal = AbortSignal.timeout(3000);
  try {
    const get = async (path: string) => {
      const response = await fetch(`${LLAMA_API}${path}`, { headers: { ...auth(key), accept: "application/json" }, redirect: "error", cache: "no-store", signal });
      return response.ok ? response.json() as Promise<unknown> : null;
    };
    const projects = await get("/api/v1/projects");
    const organization = Array.isArray(projects) ? (projects[0] as { organization_id?: unknown } | undefined)?.organization_id : null;
    if (typeof organization !== "string" || !/^[0-9a-f-]{36}$/i.test(organization)) return null;
    const account = await get(`/api/v1/organizations/${organization}/usage`) as { plan?: { name?: unknown; current_billing_period?: { end_date?: unknown } | null }; usage?: { active_free_credits_usage?: unknown } } | null;
    const grants = Array.isArray(account?.usage?.active_free_credits_usage) ? account.usage.active_free_credits_usage as { starting_balance?: unknown; remaining_balance?: unknown }[] : null;
    if (!grants) return null;
    const sum = (field: "starting_balance" | "remaining_balance") => grants.reduce((total, grant) => total + (typeof grant[field] === "number" && Number.isFinite(grant[field]) ? grant[field] as number : 0), 0);
    const end = account?.plan?.current_billing_period?.end_date;
    return { granted: sum("starting_balance"), remaining: sum("remaining_balance"), resetsAt: typeof end === "string" && !Number.isNaN(Date.parse(end)) ? end : null, plan: typeof account?.plan?.name === "string" ? account.plan.name : "" };
  } catch { return null; }
}
