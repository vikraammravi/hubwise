import { beforeEach, expect, it, vi } from "vitest";
import { getScannerCredits, readDocumentScan, ScanError, scannerConfig, scannerFailure, startDocumentScan } from "./llama-extract";

const job = "https://api.cloud.llamaindex.ai/api/v2/extract/ext-test0000job";
beforeEach(() => {
  vi.stubEnv("AI_SCANNING_ENABLED", "true");
  vi.stubEnv("LLAMA_CLOUD_API_KEY", "llx-test-only-key");
});

it("contacts nothing when scanning is switched off", async () => {
  vi.stubEnv("AI_SCANNING_ENABLED", "false");
  await expect(readDocumentScan(job)).rejects.toThrow("disabled");
  expect(fetch).not.toHaveBeenCalled();
});

it("never sends the key to an address that is not a LlamaIndex extraction job", async () => {
  for (const url of ["https://other.test/api/v2/extract/ext-test0000job", "https://api.cloud.llamaindex.ai/api/v1/projects", `${job}?redirect=x`, "not a url"]) {
    await expect(readDocumentScan(url)).rejects.toMatchObject({ reason: "not_configured" });
  }
  expect(fetch).not.toHaveBeenCalled();
});

it("uploads the file, then starts a cost-effective extraction capped at two pages", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ id: "file-1" })).mockResolvedValueOnce(Response.json({ id: "ext-test0000job" }));
  await expect(startDocumentScan("llx-test-only-key", new Blob(["%PDF"], { type: "application/pdf" }), "invoice")).resolves.toBe(job);
  const [[uploadUrl, upload], [startUrl, start]] = vi.mocked(fetch).mock.calls;
  expect(uploadUrl).toBe("https://api.cloud.llamaindex.ai/api/v1/beta/files");
  expect((upload?.body as FormData).get("purpose")).toBe("extract");
  expect(startUrl).toBe("https://api.cloud.llamaindex.ai/api/v2/extract");
  expect(JSON.parse(String(start?.body))).toMatchObject({ file_input: "file-1", configuration: { tier: "cost_effective", max_pages: 2 } });
  for (const [, init] of vi.mocked(fetch).mock.calls) expect(init).toMatchObject({ redirect: "error", signal: expect.any(AbortSignal), headers: expect.objectContaining({ Authorization: "Bearer llx-test-only-key" }) });
});

it("rejects a job id it cannot trust instead of storing it", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ id: "file-1" })).mockResolvedValueOnce(Response.json({ id: "../projects" }));
  await expect(startDocumentScan("llx-test-only-key", new Blob(["x"]), "invoice")).rejects.toMatchObject({ reason: "service_error" });
});

it.each([
  [401, "key_rejected", true], [403, "access_blocked", true], [402, "limit_reached", true], [429, "limit_reached", true],
  [400, "file_rejected", false], [415, "file_rejected", false], [404, "service_error", false], [500, "service_error", false],
])("classifies a %s answer as %s without exposing details to staff", (status, reason, refused) => {
  const error = scannerFailure(status);
  expect(error).toBeInstanceOf(ScanError);
  expect(error).toMatchObject({ reason, usedNothing: refused });
  expect(error.message).not.toMatch(/llama|azure|key|server|network|credit|quota/i);
  expect(error.message).toMatch(/by hand/);
});

it("treats network failures and unusable answers as a service problem that may have used credits", async () => {
  vi.mocked(fetch).mockRejectedValue(new TypeError("fetch failed"));
  await expect(startDocumentScan("llx-test-only-key", new Blob(["x"]), "receipt")).rejects.toMatchObject({ reason: "service_error", usedNothing: false });
  vi.mocked(fetch).mockResolvedValue(new Response("<html>", { status: 200 }));
  await expect(readDocumentScan(job)).rejects.toMatchObject({ reason: "service_error" });
});

it("reads finished, failed and running jobs, deleting the uploaded copy once a job is over", async () => {
  const answers = [Response.json({ status: "COMPLETED", extract_result: { total: 5 }, file_input: "file-0001" }), new Response(null, { status: 204 }),
    Response.json({ status: "CANCELLED", file_input: "file-0002" }), new Response(null, { status: 500 }), Response.json({ status: "PENDING", file_input: "file-0003" })];
  vi.mocked(fetch).mockImplementation(async () => answers.shift()!);
  await expect(readDocumentScan(job)).resolves.toEqual({ status: "succeeded", result: { total: 5 } });
  await expect(readDocumentScan(job)).resolves.toEqual({ status: "failed" });
  await expect(readDocumentScan(job)).resolves.toEqual({ status: "running" });
  const deletes = vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "DELETE").map(([url]) => url);
  expect(deletes).toEqual(["https://api.cloud.llamaindex.ai/api/v1/beta/files/file-0001", "https://api.cloud.llamaindex.ai/api/v1/beta/files/file-0002"]);
});

it("treats a refused extraction request as a scanner problem, not a bad photo, and removes the upload", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const answers = [Response.json({ id: "file-0001" }), new Response("bad schema", { status: 422 }), new Response(null, { status: 204 })];
  vi.mocked(fetch).mockImplementation(async () => answers.shift()!);
  await expect(startDocumentScan("llx-test-only-key", new Blob(["x"]), "invoice")).rejects.toMatchObject({ reason: "not_configured", usedNothing: true });
  expect(vi.mocked(fetch).mock.calls[2]).toEqual(["https://api.cloud.llamaindex.ai/api/v1/beta/files/file-0001", expect.objectContaining({ method: "DELETE" })]);
});

it.each([["", "missing"], ["sk-not-llama", "malformed"]])("hides a %s key from staff", (value) => {
  vi.stubEnv("LLAMA_CLOUD_API_KEY", value);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  expect(() => scannerConfig()).toThrow(/temporarily unavailable/);
});

it("reads the credit balance, and gives nothing rather than an error when the account cannot be read", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json([{ id: "p", organization_id: "f8e9e72f-6ca9-49e9-826e-aeb83b8b21d1" }]))
    .mockResolvedValueOnce(Response.json({ plan: { name: "free_v2", current_billing_period: { end_date: "2027-01-04T16:00:00Z" } }, usage: { active_free_credits_usage: [{ starting_balance: 10000, remaining_balance: 9944 }] } }));
  await expect(getScannerCredits()).resolves.toEqual({ granted: 10000, remaining: 9944, resetsAt: "2027-01-04T16:00:00Z", plan: "free_v2" });
  expect(vi.mocked(fetch).mock.calls[1][0]).toBe("https://api.cloud.llamaindex.ai/api/v1/organizations/f8e9e72f-6ca9-49e9-826e-aeb83b8b21d1/usage");
  // Kept for a minute, so console refreshes do not call LlamaIndex each time.
  await expect(getScannerCredits()).resolves.toMatchObject({ remaining: 9944 });
  expect(fetch).toHaveBeenCalledTimes(2);
  vi.useFakeTimers({ now: Date.now() + 61000, toFake: ["Date"] });
  vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 401 }));
  await expect(getScannerCredits()).resolves.toBeNull();
  vi.setSystemTime(Date.now() + 61000);
  vi.mocked(fetch).mockRejectedValueOnce(new TypeError("offline"));
  await expect(getScannerCredits()).resolves.toBeNull();
  vi.useRealTimers();
  vi.stubEnv("LLAMA_CLOUD_API_KEY", "");
  await expect(getScannerCredits()).resolves.toBeNull();
});
