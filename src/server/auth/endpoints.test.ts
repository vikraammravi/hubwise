import { beforeEach, expect, it, vi } from "vitest";
import { completePasswordReset, requestPasswordReset } from "./endpoints";
import { completeReset, requestReset } from "./password-reset";

const later = vi.hoisted(() => [] as (() => unknown)[]);
vi.mock("next/server", async original => ({ ...await original<typeof import("next/server")>(), after: (task: () => unknown) => { later.push(task); } }));
vi.mock("./password-reset", () => ({ requestReset: vi.fn(async () => undefined), completeReset: vi.fn(), passwordResetEmailReady: () => !!process.env.RESEND_API_KEY }));

const post = (path: string, body: unknown, headers: Record<string, string> = {}) => new Request(`https://www.aahastore.com${path}`, {
  method: "POST", body: JSON.stringify(body), headers: { origin: "https://www.aahastore.com", host: "www.aahastore.com", "content-type": "application/json", "x-forwarded-for": "203.0.113.9, 10.0.0.1", ...headers },
});
beforeEach(() => { later.length = 0; vi.stubEnv("RESEND_API_KEY", "re_test_only_key_123"); vi.stubEnv("BUSINESS_DEFAULT_HOSTS", "www.aahastore.com,aahastore.com"); vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "hubwise-app.vercel.app"); });

it("always answers the same and looks the account up only after replying", async () => {
  const response = await requestPasswordReset(post("/api/password-reset", { email: "manager@example.com", business: "aaha" }));
  expect(await response.json()).toEqual({ sent: true });
  expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  expect(requestReset).not.toHaveBeenCalled();
  await Promise.all(later.map(task => task()));
  expect(requestReset).toHaveBeenCalledWith({ email: "manager@example.com", scope: { business: "aaha" }, origin: "https://www.aahastore.com", clientAddress: null });
  // X-Forwarded-For is set by the client; only the platform's X-Real-IP is used for limits.
  later.length = 0;
  await requestPasswordReset(post("/api/password-reset", { email: "manager@example.com", business: "aaha" }, { "x-real-ip": "198.51.100.7" }));
  await Promise.all(later.map(task => task()));
  expect(vi.mocked(requestReset).mock.calls[1][0].clientAddress).toBe("198.51.100.7");
});

it("tells the page to use the sign-in service's email while Hubwise email is not set up", async () => {
  vi.stubEnv("RESEND_API_KEY", "");
  const response = await requestPasswordReset(post("/api/password-reset", { email: "manager@example.com", business: "aaha" }));
  expect(await response.json()).toEqual({ fallback: true });
  expect(later).toHaveLength(0);
});

it("on the console every reset is for the console, whatever business is named", async () => {
  vi.stubEnv("APP_SURFACE", "platform");
  await requestPasswordReset(post("/api/password-reset", { email: "owner@example.com", business: "aaha" }));
  await Promise.all(later.map(task => task()));
  expect(vi.mocked(requestReset).mock.calls[0][0].scope).toBe("platform");
});

it.each([
  ["another site", post("/api/password-reset", { email: "a@example.com", business: "aaha" }, { origin: "https://evil.example" })],
  ["no business on the business app", post("/api/password-reset", { email: "a@example.com" })],
  ["a form post", post("/api/password-reset", { email: "a@example.com", business: "aaha" }, { "content-type": "text/plain" })],
])("refuses %s", async (_, request) => {
  expect((await requestPasswordReset(request)).status).toBe(400);
  expect(later).toHaveLength(0);
});

it("completes a reset and returns where to sign in", async () => {
  vi.mocked(completeReset).mockResolvedValueOnce({ ok: true, signInPath: "/aaha", signedOutElsewhere: false })
    .mockResolvedValueOnce({ ok: false, error: "This reset link is invalid or expired. Request a new one.", status: 400, code: "invalid_link" })
    .mockResolvedValueOnce({ ok: false, error: "Password must be 12–128 characters.", status: 400 });
  const done = await completePasswordReset(post("/api/password-reset/complete", { token: "t", password: "a-new-password-1", business: "aaha" }));
  expect(await done.json()).toEqual({ signInPath: "/aaha", signedOutElsewhere: false });
  const refused = await completePasswordReset(post("/api/password-reset/complete", { token: "t", password: "a-new-password-1", business: "aaha" }));
  expect(refused.status).toBe(400);
  // Only a dead link carries the code that tells the page to drop it.
  expect(await refused.json()).toEqual({ error: "This reset link is invalid or expired. Request a new one.", code: "invalid_link" });
  expect(await (await completePasswordReset(post("/api/password-reset/complete", { token: "t", password: "a-new-password-1", business: "aaha" }))).json()).toEqual({ error: "Password must be 12–128 characters." });
});

it("never builds links on a host that is not this deployment's, even when Host and Origin agree", async () => {
  const spoofed = new Request("https://attacker.example/api/password-reset", { method: "POST", body: JSON.stringify({ email: "manager@example.com", business: "aaha" }),
    headers: { origin: "https://attacker.example", host: "attacker.example", "content-type": "application/json" } });
  expect(await (await requestPasswordReset(spoofed)).json()).toEqual({ sent: true });
  await Promise.all(later.map(task => task()));
  expect(vi.mocked(requestReset).mock.calls[0][0].origin).toBe("https://hubwise-app.vercel.app");
});
