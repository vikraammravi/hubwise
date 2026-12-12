import { beforeEach, expect, it, vi } from "vitest";
import { addSendingDomain, DomainError, domainAdminKey, getSendingDomain, validDomainName, verifySendingDomain } from "./resend-domains";

const domain = { id: "dom_123", name: "aahastore.com", status: "not_started", records: [
  { record: "SPF", name: "send", type: "MX", ttl: "Auto", status: "not_started", value: "feedback-smtp.us-east-1.amazonses.com", priority: 10 },
  { record: "DKIM", name: "resend._domainkey", type: "TXT", ttl: "Auto", status: "not_started", value: "p=MIGf..." },
] };
beforeEach(() => { vi.stubEnv("RESEND_API_KEY", "re_sending_only_key"); vi.stubEnv("RESEND_ADMIN_API_KEY", "re_full_access_key1"); });

it("prefers the console's full-access key and contacts nothing without a key", async () => {
  expect(domainAdminKey()).toBe("re_full_access_key1");
  vi.stubEnv("RESEND_ADMIN_API_KEY", "");
  expect(domainAdminKey()).toBe("re_sending_only_key");
  vi.stubEnv("RESEND_API_KEY", "");
  await expect(getSendingDomain("dom_123")).rejects.toMatchObject({ reason: "not_configured" });
  expect(fetch).not.toHaveBeenCalled();
});

it("adds a new domain and returns its DNS records", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ data: [] })).mockResolvedValueOnce(Response.json(domain));
  const { domain: added, created } = await addSendingDomain("aahastore.com");
  expect(created).toBe(true);
  expect(added).toMatchObject({ id: "dom_123", name: "aahastore.com", status: "not_started" });
  expect(added.records).toEqual([expect.objectContaining({ type: "MX", name: "send", priority: 10 }), expect.objectContaining({ type: "TXT", name: "resend._domainkey", priority: null })]);
  const [, [url, init]] = vi.mocked(fetch).mock.calls;
  expect(url).toBe("https://api.resend.com/domains");
  expect(init).toMatchObject({ method: "POST", redirect: "error", body: JSON.stringify({ name: "aahastore.com" }) });
  expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer re_full_access_key1");
});

it("reuses a domain the account already has", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ data: [{ id: "dom_123", name: "aahastore.com" }] })).mockResolvedValueOnce(Response.json(domain));
  expect((await addSendingDomain("aahastore.com")).created).toBe(false);
  expect(vi.mocked(fetch).mock.calls[1][0]).toBe("https://api.resend.com/domains/dom_123");
  expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
});

it("asks for a check, then reads the result", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ object: "domain", id: "dom_123" })).mockResolvedValueOnce(Response.json({ ...domain, status: "verified" }));
  await expect(verifySendingDomain("dom_123")).resolves.toMatchObject({ status: "verified" });
  expect(vi.mocked(fetch).mock.calls[0]).toEqual(["https://api.resend.com/domains/dom_123/verify", expect.objectContaining({ method: "POST" })]);
});

it.each([[401, "{}", "key_rejected"], [403, '{"name":"restricted_api_key"}', "key_rejected"], [403, '{"name":"validation_error"}', "rejected"], [404, "{}", "not_found"], [429, "{}", "limit_reached"], [502, "{}", "service_error"]])("maps %s %s to %s", async (status, body, reason) => {
  vi.mocked(fetch).mockResolvedValue(new Response(body, { status }));
  await expect(getSendingDomain("dom_123")).rejects.toMatchObject({ reason });
});

it("never sends odd names or ids to the provider", async () => {
  for (const name of ["localhost", "aahastore.com/x", "*.aahastore.com", "AAHASTORE.COM", "1.2.3.4", "a..com"]) expect(validDomainName(name)).toBe(false);
  await expect(addSendingDomain("evil.com/../x")).rejects.toBeInstanceOf(DomainError);
  await expect(getSendingDomain("../../emails")).rejects.toMatchObject({ reason: "not_found" });
  expect(fetch).not.toHaveBeenCalled();
});
