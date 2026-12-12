import { beforeEach, expect, it, vi } from "vitest";
import { emailConfig, safeSenderName, sendEmail, validEmailAddress } from "./email";

const message = { to: "manager@example.com", subject: "Invoice", html: "<p>Hi</p>", text: "Hi", fromName: "Spice Route" };
beforeEach(() => {
  vi.stubEnv("EMAIL_PROVIDER", "resend");
  vi.stubEnv("RESEND_API_KEY", "re_test_only_key_123");
  vi.stubEnv("EMAIL_FROM", "no-reply@example.com");
});

it("is not set up without a well-formed key and sender, and then contacts nobody", async () => {
  vi.stubEnv("RESEND_API_KEY", "not-a-key");
  expect(emailConfig()).toBeNull();
  await expect(sendEmail(message)).resolves.toEqual({ ok: false, provider: "resend", reason: "not_configured" });
  vi.stubEnv("RESEND_API_KEY", "re_test_only_key_123");
  vi.stubEnv("EMAIL_FROM", "not an address");
  expect(emailConfig()).toBeNull();
  vi.stubEnv("EMAIL_FROM", "no-reply@example.com");
  vi.stubEnv("EMAIL_PROVIDER", "smtp");
  expect(emailConfig()).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it("sends through Resend with the business as sender name, reply-to and a base64 attachment", async () => {
  vi.mocked(fetch).mockResolvedValue(Response.json({ id: "email-1" }));
  await expect(sendEmail({ ...message, fromName: 'Spice "Route" <Kitchens>', replyTo: "owner@example.com", attachments: [{ filename: "WK-1.pdf", content: new Uint8Array([37, 80, 68, 70]), contentType: "application/pdf" }] }))
    .resolves.toEqual({ ok: true, provider: "resend", id: "email-1" });
  const [url, init] = vi.mocked(fetch).mock.calls[0];
  expect(url).toBe("https://api.resend.com/emails");
  expect(init).toMatchObject({ method: "POST", redirect: "error", cache: "no-store" });
  expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer re_test_only_key_123");
  expect(JSON.parse(String(init?.body))).toEqual({
    from: "Spice Route Kitchens <no-reply@example.com>", to: ["manager@example.com"], subject: "Invoice", html: "<p>Hi</p>", text: "Hi",
    reply_to: "owner@example.com", attachments: [{ filename: "WK-1.pdf", content: "JVBERg==", content_type: "application/pdf" }],
  });
});

it.each([[401, "{}", "key_rejected"], [403, '{"name":"invalid_api_key"}', "key_rejected"], [403, '{"name":"validation_error"}', "rejected"], [429, "{}", "limit_reached"], [500, "{}", "service_error"], [422, "{}", "rejected"]])("reports a %s answer (%s) as %s", async (status, body, reason) => {
  vi.mocked(fetch).mockResolvedValue(new Response(body, { status }));
  await expect(sendEmail(message)).resolves.toEqual({ ok: false, provider: "resend", reason });
});

it("never throws: network failures and bad addresses are reported", async () => {
  vi.mocked(fetch).mockRejectedValue(new TypeError("timeout"));
  await expect(sendEmail(message)).resolves.toMatchObject({ ok: false, reason: "service_error" });
  await expect(sendEmail({ ...message, to: "two@example.com, three@example.com" })).resolves.toMatchObject({ ok: false, reason: "rejected" });
});

it("leaves off a reply address it does not accept instead of failing the email", async () => {
  vi.mocked(fetch).mockResolvedValue(Response.json({ id: "email-1" }));
  await expect(sendEmail({ ...message, replyTo: "bad\r\nBcc: x@example.com" })).resolves.toMatchObject({ ok: true });
  const body = JSON.parse(String(vi.mocked(fetch).mock.calls.at(-1)?.[1]?.body));
  expect(body.reply_to).toBeUndefined();
  expect(JSON.stringify(body)).not.toContain("Bcc");
});

it("accepts single plain addresses only", () => {
  expect(validEmailAddress("a.b+c@example.co")).toBe(true);
  for (const bad of ["a@b", "a b@example.com", "<a@example.com>", "a@example.com,b@example.com"]) expect(validEmailAddress(bad)).toBe(false);
  expect(safeSenderName("\r\n")).toBe("Hubwise");
});
