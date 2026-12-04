import { beforeEach, expect, it, vi } from "vitest";
import { queryResult } from "@tests/mocks/supabase";
import { purchaseReceipt } from "@tests/mocks/receipts";
import { receiptAccess } from "@/server/business/vendor-documents/access";
import { POST, PATCH, GET, DELETE } from "./document";
import { businessId } from "@tests/mocks/workspaces";

vi.mock("@/server/business/vendor-documents/access", () => ({
  receiptAccess: vi.fn(),
  receiptError: (error: Error) => Response.json({ error: error.message }, { status: 400 }),
  receiptScope: (query: unknown) => query,
  receiptSelection: "id,file_name,category,status,details,warnings,scan_status,created_at",

}));
const context = { params: Promise.resolve({ id: purchaseReceipt.id }) };
const storage = { download: vi.fn(), createSignedUrl: vi.fn() };
const database = { from: vi.fn(), rpc: vi.fn(), storage: { from: vi.fn() } };
function request(method: string, body?: unknown) {
  return new Request(`https://app.test/api/admin/receipts/${purchaseReceipt.id}`, { method, headers: { origin: "https://app.test", "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
}
beforeEach(() => {
  vi.stubEnv("AI_SCANNING_ENABLED", "true");
  vi.stubEnv("LLAMA_CLOUD_API_KEY", "llx-test-only-key");
  vi.mocked(receiptAccess).mockResolvedValue({ db: database, user: { id: "admin-test" } } as unknown as Awaited<ReturnType<typeof receiptAccess>>);
  database.from.mockReturnValue(queryResult({ file_path: "private/original.pdf", model: "prebuilt-invoice" }));
  database.storage.from.mockReturnValue(storage);
  storage.download.mockResolvedValue({ data: new Blob(["test"], { type: "application/pdf" }), error: null });
});
it("does not contact the scanner when a scan reservation is denied", async () => {
  database.rpc.mockResolvedValue({ data: false, error: null });
  const response = await POST(request("POST"), context);
  expect(response.status).toBe(429);
  expect(fetch).not.toHaveBeenCalled();
  expect(storage.download).not.toHaveBeenCalled();
  expect(database.rpc).toHaveBeenCalledWith("reserve_receipt_scan", { p_receipt_id: purchaseReceipt.id, p_user_id: "admin-test" });
});
it("passes the authorized business to the new reservation and still contacts no scanner when quota is refused", async () => {
  vi.stubEnv("NEXT_PUBLIC_BUSINESS_WORKSPACES_ENABLED", "true");
  vi.mocked(receiptAccess).mockResolvedValue({ db: database, user: { id: "admin-test" }, businessId, locationId: null } as unknown as Awaited<ReturnType<typeof receiptAccess>>);
  database.rpc.mockResolvedValue({ data: false, error: null });
  expect((await POST(request("POST"), context)).status).toBe(429);
  expect(database.rpc).toHaveBeenCalledWith("reserve_receipt_scan_for_business", { p_business_id: businessId, p_receipt_id: purchaseReceipt.id, p_user_id: "admin-test" });
  expect(fetch).not.toHaveBeenCalled();
  expect(storage.download).not.toHaveBeenCalled();
});
it("stops before file access when authorization fails", async () => {
  vi.mocked(receiptAccess).mockRejectedValue(new Error("Sign in first."));
  await POST(request("POST"), context);
  expect(database.from).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});
it("rejects unreviewed or malformed saves without updating records", async () => {
  const response = await PATCH(request("PATCH", { details: purchaseReceipt.details, category: "Supplier Invoice", reviewed: false }), context);
  expect((await response.json()).error).toContain("reviewed");
  expect(database.from).not.toHaveBeenCalled();
  const malformed = await PATCH(request("PATCH", { details: { items: [null] }, category: "Supplier Invoice", reviewed: true }), context);
  expect(malformed.status).toBe(400);
});
it("does not return private file paths, operation URLs or usage counters", async () => {
  database.from.mockReturnValue(queryResult({ ...purchaseReceipt, file_path: "private/path", operation_url: "private-operation", scan_usage: { month: 10 } }));
  const response = await GET(request("GET"), context);
  const body = await response.json();
  expect(body.receipt).toEqual(purchaseReceipt);
  expect(body.receipt).not.toHaveProperty("file_path");
  expect(body.receipt).not.toHaveProperty("scan_usage");
});

it("soft-deletes without resetting usage or removing the original, and guards running scans", async () => {
  const query = queryResult({ id: purchaseReceipt.id });
  database.from.mockReturnValue(query);
  const response = await DELETE(request("DELETE"), context);
  expect(response.status).toBe(200);
  expect(query.update).toHaveBeenCalledWith({ deleted_at: expect.any(String), updated_at: expect.any(String) });
  expect(query.is).toHaveBeenCalledWith("deleted_at", null);
  expect(query.neq).toHaveBeenCalledWith("scan_status", "RUNNING");
  expect(query.delete).not.toHaveBeenCalled();
  expect(storage.download).not.toHaveBeenCalled();
});

it("does not delete an invoice if no eligible active row was updated", async () => {
  database.from.mockReturnValue(queryResult(null));
  const response = await DELETE(request("DELETE"), context);
  expect((await response.json()).error).toContain("Wait for any running scan");
});

it("fails closed when quota storage is unavailable", async () => {
 database.rpc.mockResolvedValue({ data: null, error: { message: "unavailable" } });
 const response = await POST(request("POST"), context);
 expect(response.status).toBe(400);
 expect(fetch).not.toHaveBeenCalled();
 expect(storage.download).not.toHaveBeenCalled();
});

const startedAt = "2026-12-01T00:01:02.123456+00:00";
const operation = "https://api.cloud.llamaindex.ai/api/v2/extract/ext-test0000job";
function workspace() {
  vi.stubEnv("NEXT_PUBLIC_BUSINESS_WORKSPACES_ENABLED", "true");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.mocked(receiptAccess).mockResolvedValue({ db: database, user: { id: "admin-test" }, businessId, locationId: null } as unknown as Awaited<ReturnType<typeof receiptAccess>>);
  database.from.mockReturnValue(queryResult({ file_path: "private/original.pdf", model: "prebuilt-invoice", scan_started_at: startedAt }));
  closes("recorded");
}
/** Reservation succeeds; closing the attempt answers with `result`. */
function closes(result: string | null) {
  database.rpc.mockImplementation(async (name: string) => ({ data: name === "finish_receipt_scan" ? result : true, error: null }));
}
const finish = (reason: string | null, refundUser: string | null, succeeded = false) => ({ p_business_id: businessId, p_receipt_id: purchaseReceipt.id, p_started_at: startedAt, p_succeeded: succeeded, p_reason: reason, p_refund_user: refundUser, p_unsent_only: false });

it.each([[401, "key_rejected"], [403, "access_blocked"], [429, "limit_reached"]])("gives the allowance back and reports %s as %s when the scanner refuses", async (status, reason) => {
  workspace();
  closes("refunded");
  vi.mocked(fetch).mockResolvedValue(new Response(null, { status }));
  const response = await POST(request("POST"), context);
  expect(response.status).toBe(503);
  const { error } = await response.json();
  expect(error).toMatch(/by hand\. This try did not use your allowance\.$/);
  expect(error).not.toMatch(/llama|azure|key/i);
  expect(database.rpc).toHaveBeenCalledWith("finish_receipt_scan", finish(reason, "admin-test"));
});

it("keeps the allowance used when the file is unreadable or the scanner may have started", async () => {
  workspace();
  vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 400 }));
  const unreadable = await POST(request("POST"), context);
  expect(unreadable.status).toBe(400);
  expect((await unreadable.json()).error).not.toContain("allowance");
  expect(database.rpc).toHaveBeenCalledWith("finish_receipt_scan", finish("file_rejected", null));
  vi.mocked(fetch).mockRejectedValue(new TypeError("timeout"));
  expect((await POST(request("POST"), context)).status).toBe(503);
  expect(database.rpc).toHaveBeenCalledWith("finish_receipt_scan", finish("service_error", null));
});

it("gives the allowance back when the original could not be read before contacting the scanner", async () => {
  workspace();
  storage.download.mockResolvedValue({ data: null, error: { message: "gone" } });
  await POST(request("POST"), context);
  expect(fetch).not.toHaveBeenCalled();
  expect(database.rpc).toHaveBeenCalledWith("finish_receipt_scan", finish("interrupted", "admin-test"));
});

it("releases a failed scan and promises no refund when the outcome cannot be recorded", async () => {
  workspace();
  const query = queryResult({ file_path: "private/original.pdf", model: "prebuilt-invoice", scan_started_at: startedAt });
  database.from.mockReturnValue(query);
  database.rpc.mockImplementation(async (name: string) => name === "finish_receipt_scan" ? { data: null, error: { code: "PGRST202" } } : { data: true, error: null });
  vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 401 }));
  const { error } = await (await POST(request("POST"), context)).json();
  expect(error).not.toContain("allowance");
  expect(query.update).toHaveBeenCalledWith({ scan_status: "FAILED", operation_url: null });
});

const running = (minutes: number) => ({ ...purchaseReceipt, scan_status: "RUNNING", operation_url: operation, scan_started_at: new Date(Date.now() - minutes * 60000).toISOString() });
it("keeps waiting through a brief refusal, then stops so a receipt never stays scanning for good", async () => {
  workspace();
  vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 401 }));
  database.from.mockReturnValue(queryResult(running(1)));
  expect((await (await GET(request("GET"), context)).json()).receipt.scan_status).toBe("RUNNING");
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(database.rpc).not.toHaveBeenCalledWith("finish_receipt_scan", expect.anything());
  database.from.mockReturnValue(queryResult(running(3)));
  expect((await (await GET(request("GET"), context)).json()).receipt.scan_status).toBe("FAILED");
  expect(database.rpc).toHaveBeenCalledWith("finish_receipt_scan", expect.objectContaining({ p_reason: "key_rejected", p_refund_user: null }));
});

it("waits ten minutes through an outage, then stops", async () => {
  workspace();
  vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 503 }));
  database.from.mockReturnValue(queryResult(running(8)));
  expect((await (await GET(request("GET"), context)).json()).receipt.scan_status).toBe("RUNNING");
  database.from.mockReturnValue(queryResult(running(11)));
  expect((await (await GET(request("GET"), context)).json()).receipt.scan_status).toBe("FAILED");
  expect(database.rpc).toHaveBeenCalledWith("finish_receipt_scan", expect.objectContaining({ p_reason: "service_error" }));
});

it("still opens a receipt whose scan was running when scanning was switched off, and releases it later", async () => {
  workspace();
  vi.stubEnv("AI_SCANNING_ENABLED", "false");
  database.from.mockReturnValue(queryResult(running(1)));
  const response = await GET(request("GET"), context);
  expect(response.status).toBe(200);
  expect((await response.json()).receipt.scan_status).toBe("RUNNING");
  expect(fetch).not.toHaveBeenCalled();
  database.from.mockReturnValue(queryResult(running(11)));
  expect((await (await GET(request("GET"), context)).json()).receipt.scan_status).toBe("FAILED");
  expect(database.rpc).toHaveBeenCalledWith("finish_receipt_scan", expect.objectContaining({ p_reason: "interrupted" }));
  expect(fetch).not.toHaveBeenCalled();
});

it("records a stored success and an unreadable file from the scanner's own result", async () => {
  workspace();
    const query = queryResult(running(1));
  database.from.mockReturnValue(query);
  vi.mocked(fetch).mockResolvedValue(Response.json({ status: "COMPLETED", extract_result: { vendor: "Bombay Foods", total: 22.6 } }));
  expect((await GET(request("GET"), context)).status).toBe(200);
  expect(fetch).toHaveBeenCalledWith(operation, expect.objectContaining({ headers: expect.objectContaining({ Authorization: "Bearer llx-test-only-key" }), redirect: "error" }));
  expect(query.update).toHaveBeenCalledWith(expect.objectContaining({ scan_status: "SUCCEEDED", details: expect.objectContaining({ vendor: "Bombay Foods", total: 22.6 }) }));
  expect(database.rpc).toHaveBeenCalledWith("finish_receipt_scan", expect.objectContaining({ p_succeeded: true, p_reason: null }));
  database.from.mockReturnValue(queryResult(running(1)));
  vi.mocked(fetch).mockResolvedValue(Response.json({ status: "RUNNING" }));
  expect((await (await GET(request("GET"), context)).json()).receipt.scan_status).toBe("RUNNING");
  vi.mocked(fetch).mockResolvedValue(Response.json({ status: "FAILED", error_message: "broken" }));
  expect((await (await GET(request("GET"), context)).json()).receipt.scan_status).toBe("FAILED");
  expect(database.rpc).toHaveBeenCalledWith("finish_receipt_scan", expect.objectContaining({ p_succeeded: false, p_reason: "file_rejected" }));
});

it("records a broken scanner setting as a failed attempt so the console can show it", async () => {
  workspace();
  closes("refunded");
  vi.stubEnv("LLAMA_CLOUD_API_KEY", "");
  expect((await POST(request("POST"), context)).status).toBe(503);
  expect(fetch).not.toHaveBeenCalled();
  expect(database.rpc).toHaveBeenCalledWith("finish_receipt_scan", finish("not_configured", "admin-test"));
});

it("reserves and reports nothing when scanning is switched off on purpose", async () => {
  workspace();
  vi.stubEnv("AI_SCANNING_ENABLED", "false");
  expect((await POST(request("POST"), context)).status).toBe(400);
  expect(database.rpc).not.toHaveBeenCalled();
});

it("promises no refund once the daily refund cap is reached", async () => {
  workspace();
  closes("recorded");
  vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 401 }));
  expect((await (await POST(request("POST"), context)).json()).error).not.toContain("allowance");
});

it("does not give up on one failed check when the next one brings the result", async () => {
  workspace();
  database.from.mockReturnValue(queryResult(running(30)));
  vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(Response.json({ status: "COMPLETED", extract_result: {} }));
  await GET(request("GET"), context);
  expect(database.rpc).toHaveBeenCalledWith("finish_receipt_scan", expect.objectContaining({ p_succeeded: true }));
  expect(database.rpc).not.toHaveBeenCalledWith("finish_receipt_scan", expect.objectContaining({ p_succeeded: false }));
});

it("cleans up only scans the scanner never accepted, and keeps the status when nothing was closed", async () => {
  workspace();
  closes(null);
  database.from.mockReturnValue(queryResult({ ...running(5), operation_url: null }));
  expect((await (await GET(request("GET"), context)).json()).receipt.scan_status).toBe("RUNNING");
  expect(database.rpc).toHaveBeenCalledWith("finish_receipt_scan", expect.objectContaining({ p_reason: "interrupted", p_unsent_only: true }));
});

it("uploads, starts a two-page cost-effective extraction and pins its tracking to the same attempt", async () => {
  workspace();
  const query = queryResult({ id: purchaseReceipt.id, file_path: "private/original.pdf", model: "prebuilt-receipt", scan_started_at: startedAt });
  database.from.mockReturnValue(query);
  vi.mocked(fetch).mockImplementation(async url => String(url).endsWith("/api/v1/beta/files") ? Response.json({ id: "file-1" }) : Response.json({ id: "ext-test0000job", status: "PENDING" }));
  expect((await POST(request("POST"), context)).status).toBe(202);
  const [, start] = vi.mocked(fetch).mock.calls[1];
  expect(vi.mocked(fetch).mock.calls[1][0]).toBe("https://api.cloud.llamaindex.ai/api/v2/extract");
  expect(JSON.parse(String(start?.body))).toMatchObject({ file_input: "file-1", configuration: { tier: "cost_effective", max_pages: 2, system_prompt: expect.stringContaining("receipt") } });
  expect(query.update).toHaveBeenCalledWith({ operation_url: operation });
  expect(query.eq).toHaveBeenCalledWith("scan_status", "RUNNING");
  expect(query.eq).toHaveBeenCalledWith("scan_started_at", startedAt);
});

it("never sends the key to an address that is not a LlamaIndex job, and releases such a scan", async () => {
  workspace();
  database.from.mockReturnValue(queryResult({ ...running(3), operation_url: "https://receipt-test.cognitiveservices.azure.com/documentintelligence/documentModels/x/analyzeResults/1" }));
  expect((await (await GET(request("GET"), context)).json()).receipt.scan_status).toBe("FAILED");
  expect(fetch).not.toHaveBeenCalled();
  expect(database.rpc).toHaveBeenCalledWith("finish_receipt_scan", expect.objectContaining({ p_reason: "not_configured" }));
});

it("treats a used-up credit balance as the limit, giving the allowance back", async () => {
  workspace();
  closes("refunded");
  vi.mocked(fetch).mockImplementation(async url => String(url).endsWith("/api/v1/beta/files") ? Response.json({ id: "file-1" }) : new Response(null, { status: 402 }));
  const response = await POST(request("POST"), context);
  expect((await response.json()).error).toMatch(/busy right now/);
  expect(database.rpc).toHaveBeenCalledWith("finish_receipt_scan", finish("limit_reached", "admin-test"));
});
