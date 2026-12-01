import { beforeEach, expect, it, vi } from "vitest";
import { azureConfig, azureFailure, readDocumentScan, ScanError, startDocumentScan } from "./azure-document-intelligence";

const endpoint = "https://receipt-test.cognitiveservices.azure.com";
beforeEach(() => {
  vi.stubEnv("AZURE_DOCUMENT_SCANNING_ENABLED", "true");
  vi.stubEnv("AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT", endpoint);
  vi.stubEnv("AZURE_DOCUMENT_INTELLIGENCE_KEY", "test-only");
});

it("blocks polling without contacting Azure when scanning is disabled", async () => {
  vi.stubEnv("AZURE_DOCUMENT_SCANNING_ENABLED", "false");
  await expect(readDocumentScan(endpoint + "/documentintelligence/documentModels/test")).rejects.toThrow("disabled");
  expect(fetch).not.toHaveBeenCalled();
});

it("rejects untrusted operation origins and paths before sending the key", async () => {
  for (const url of ["https://other.test/documentintelligence/documentModels/test", endpoint + "/other"]) {
    await expect(readDocumentScan(url)).rejects.toThrow("Invalid scan operation");
  }
  expect(fetch).not.toHaveBeenCalled();
});

it("retains the two-page scan cap, timeout and redirect protection", async () => {
  const operation = endpoint + "/documentintelligence/documentModels/prebuilt-invoice/analyzeResults/test";
  vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 202, headers: { "operation-location": operation } }));
  const config = azureConfig();
  await expect(startDocumentScan(config.endpoint, config.key, "prebuilt-invoice", new Blob(["pdf"])) ).resolves.toBe(operation);
  expect(fetch).toHaveBeenCalledWith(expect.stringContaining("pages=1-2"), expect.objectContaining({ method: "POST", redirect: "error", signal: expect.any(AbortSignal) }));
});

it.each([
  [401, "key_rejected", true], [403, "access_blocked", true], [429, "limit_reached", true],
  [400, "file_rejected", false], [415, "file_rejected", false], [404, "service_error", false], [500, "service_error", false], [503, "service_error", false],
])("classifies Azure %s as %s without exposing server details to staff", (status, reason, refused) => {
  const error = azureFailure(status);
  expect(error).toBeInstanceOf(ScanError);
  expect(error).toMatchObject({ reason, usedNothing: refused });
  expect(error.message).not.toMatch(/azure|key|server|network|firewall|quota/i);
  expect(error.message).toMatch(/by hand/);
});

it("treats network failures and timeouts as a service problem that may have used a scan", async () => {
  vi.mocked(fetch).mockRejectedValue(new TypeError("fetch failed: secret host"));
  await expect(startDocumentScan(endpoint, "test-only", "prebuilt-invoice", new Blob(["pdf"]))).rejects.toMatchObject({ reason: "service_error", usedNothing: false });
});

it.each([["AZURE_DOCUMENT_INTELLIGENCE_KEY", ""], ["AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT", "not a url"], ["AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT", "https://other.example"]])("hides a bad %s from staff", (name, value) => {
  vi.stubEnv(name, value);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  expect(() => azureConfig()).toThrow(/temporarily unavailable/);
});

it("treats a wrong address or model as not configured, and unusable answers as a service problem", async () => {
  vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 404 }));
  await expect(startDocumentScan(endpoint, "test-only", "prebuilt-invoice", new Blob(["pdf"]))).rejects.toMatchObject({ reason: "not_configured", usedNothing: true });
  vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 202, headers: { "operation-location": "not a url" } }));
  await expect(startDocumentScan(endpoint, "test-only", "prebuilt-invoice", new Blob(["pdf"]))).rejects.toMatchObject({ reason: "service_error" });
  vi.mocked(fetch).mockResolvedValue(new Response("<html>", { status: 200 }));
  await expect(readDocumentScan(endpoint + "/documentintelligence/documentModels/x")).rejects.toMatchObject({ reason: "service_error" });
});
