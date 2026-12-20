import { createHash } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import { fakeTables } from "@tests/mocks/fake-tables";
import { completeReset, requestReset } from "./password-reset";
import { setPassword, signOutEverywhere } from "@/server/infrastructure/identity";
import { keyedHash } from "@/server/infrastructure/keyed-hash";

vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdmin: vi.fn() }));
vi.mock("@/server/infrastructure/identity", () => ({ setPassword: vi.fn(async () => true), signOutEverywhere: vi.fn(async () => true) }));
type Admin = Parameters<typeof requestReset>[1];
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const origin = "https://www.aahastore.com";

function world() {
  return fakeTables({
    businesses: [
      { id: "aaha-id", slug: "aaha", name: "Aaha", status: "active", settings: { branding: { accent: "#C2410C", logo_url: "/aaha-logo.png" }, invoice_contact: { email: "accounts@aahastore.com" } } },
      { id: "maple-id", slug: "maple-kitchen", name: "Maple", status: "active", settings: {} },
      { id: "setup-id", slug: "setup-co", name: "Setup", status: "provisioning", settings: {} },
    ],
    profiles: [
      { id: "manager", email: "Manager@Example.com", status: "active" },
      { id: "owner", email: "owner@example.com", status: "active" },
      { id: "left", email: "left@example.com", status: "inactive" },
    ],
    business_memberships: [
      { business_id: "aaha-id", user_id: "manager", status: "active" },
      { business_id: "aaha-id", user_id: "left", status: "active" },
    ],
    platform_administrators: [{ user_id: "owner", is_active: true }],
  });
}
const sentEmails = () => vi.mocked(fetch).mock.calls.filter(([url]) => url === "https://api.resend.com/emails").map(([, init]) => JSON.parse(String(init?.body)));
const linkToken = (email: { text: string }) => email.text.match(/#token=([A-Za-z0-9_-]{43})/)?.[1] ?? "";

beforeEach(() => {
  vi.stubEnv("RESEND_API_KEY", "re_test_only_key_123");
  vi.stubEnv("EMAIL_FROM", "no-reply@aahastore.com");
  vi.mocked(fetch).mockResolvedValue(Response.json({ id: "email-1" }));
});

it("emails an active member a one-time link to their business's own page, in its branding", async () => {
  const db = world();
  await requestReset({ email: " manager@example.com ", scope: { business: "aaha" }, origin, clientAddress: "203.0.113.9" }, db as unknown as Admin);
  const [email] = sentEmails();
  expect(email).toMatchObject({ to: ["Manager@Example.com"], from: "Aaha <no-reply@aahastore.com>", reply_to: "accounts@aahastore.com", subject: "Reset your Aaha password" });
  expect(email.text).toContain(`${origin}/aaha/set-password?flow=reset#token=`);
  expect(email.html).toContain(`src="${origin}/aaha-logo.png"`);
  // Only the hash of the secret is stored, for this business, with the requester's address hashed.
  const token = linkToken(email);
  expect(db.rows("password_reset_tokens")).toEqual([expect.objectContaining({ user_id: "manager", business_id: "aaha-id", token_hash: sha(token) })]);
  expect(JSON.stringify(db.rows("password_reset_tokens"))).not.toContain(token);
  expect(db.rows("password_reset_tokens")[0].request_hash).toBe(keyedHash("reset-ip", "203.0.113.9"));
  expect(db.rows("password_reset_requests")).toEqual([expect.objectContaining({ request_hash: keyedHash("reset-ip", "203.0.113.9") })]);
});

it.each([
  ["an unknown email", "nobody@example.com", { business: "aaha" }],
  ["an inactive account", "left@example.com", { business: "aaha" }],
  ["a member of another business", "manager@example.com", { business: "maple-kitchen" }],
  ["a business still in setup", "manager@example.com", { business: "setup-co" }],
  ["a reserved address", "manager@example.com", { business: "admin" }],
  ["the console for a non-administrator", "manager@example.com", "platform"],
] as const)("sends nothing for %s", async (_, email, scope) => {
  const db = world();
  await requestReset({ email, scope, origin, clientAddress: null }, db as unknown as Admin);
  expect(fetch).not.toHaveBeenCalled();
  expect(db.rows("password_reset_tokens")).toHaveLength(0);
});

it("gives platform administrators a Hubwise link to the console", async () => {
  const db = world();
  await requestReset({ email: "owner@example.com", scope: "platform", origin: "https://console.example.com", clientAddress: null }, db as unknown as Admin);
  const [email] = sentEmails();
  expect(email).toMatchObject({ from: "Hubwise <no-reply@aahastore.com>", subject: "Reset your Hubwise password" });
  expect(email.reply_to).toBeUndefined();
  expect(email.text).toContain("https://console.example.com/hubwise/set-password?flow=reset#token=");
  expect(db.rows("password_reset_tokens")[0].business_id).toBeNull();
});

it("limits requests per account and per network address, and a new link ends older ones", async () => {
  const db = world();
  for (let i = 0; i < 4; i++) await requestReset({ email: "manager@example.com", scope: { business: "aaha" }, origin, clientAddress: null }, db as unknown as Admin);
  expect(sentEmails()).toHaveLength(3);
  expect(db.rows("password_reset_tokens").filter(row => !row.used_at)).toHaveLength(1);

  const busy = world();
  busy.rows("password_reset_tokens").push(...Array.from({ length: 10 }, () => ({ request_hash: keyedHash("reset-ip", "198.51.100.1"), created_at: new Date().toISOString() })));
  vi.mocked(fetch).mockClear();
  await requestReset({ email: "manager@example.com", scope: { business: "aaha" }, origin, clientAddress: "198.51.100.1" }, busy as unknown as Admin);
  expect(fetch).not.toHaveBeenCalled();
});

it("a link works once, for its own business, and signs the account out everywhere", async () => {
  const db = world();
  await requestReset({ email: "manager@example.com", scope: { business: "aaha" }, origin, clientAddress: null }, db as unknown as Admin);
  const token = linkToken(sentEmails()[0]);
  vi.mocked(fetch).mockClear();

  await expect(completeReset({ token, password: "a-new-password-1", scope: { business: "maple-kitchen" }, origin }, db as unknown as Admin)).resolves.toMatchObject({ ok: false, status: 400 });
  await expect(completeReset({ token, password: "a-new-password-1", scope: "platform", origin }, db as unknown as Admin)).resolves.toMatchObject({ ok: false, status: 400 });
  await expect(completeReset({ token, password: "short", scope: { business: "aaha" }, origin }, db as unknown as Admin)).resolves.toMatchObject({ ok: false, error: "Password must be 12–128 characters." });
  expect(setPassword).not.toHaveBeenCalled();

  await expect(completeReset({ token, password: "a-new-password-1", scope: { business: "aaha" }, origin }, db as unknown as Admin)).resolves.toEqual({ ok: true, signInPath: "/aaha", signedOutElsewhere: true });
  expect(setPassword).toHaveBeenCalledWith("manager", "a-new-password-1", db);
  expect(signOutEverywhere).toHaveBeenCalledWith("manager", db);
  expect(sentEmails()[0]).toMatchObject({ subject: "Your Aaha password was changed" });

  await expect(completeReset({ token, password: "another-password-2", scope: { business: "aaha" }, origin }, db as unknown as Admin)).resolves.toMatchObject({ ok: false, status: 400 });
  expect(setPassword).toHaveBeenCalledTimes(1);
});

it("refuses expired links and accounts that lost access, and frees the link if saving fails", async () => {
  const db = world();
  const token = "A".repeat(43);
  db.rows("password_reset_tokens").push({ id: "t1", user_id: "manager", business_id: "aaha-id", token_hash: sha(token), expires_at: new Date(Date.now() - 1000).toISOString(), used_at: null });
  await expect(completeReset({ token, password: "a-new-password-1", scope: { business: "aaha" }, origin }, db as unknown as Admin)).resolves.toMatchObject({ ok: false, status: 400 });

  db.rows("password_reset_tokens")[0].expires_at = new Date(Date.now() + 60_000).toISOString();
  vi.mocked(setPassword).mockResolvedValueOnce(false);
  await expect(completeReset({ token, password: "a-new-password-1", scope: { business: "aaha" }, origin }, db as unknown as Admin)).resolves.toMatchObject({ ok: false, status: 503 });
  expect(db.rows("password_reset_tokens")[0].used_at).toBeNull();

  db.rows("business_memberships")[0].status = "inactive";
  await expect(completeReset({ token, password: "a-new-password-1", scope: { business: "aaha" }, origin }, db as unknown as Admin)).resolves.toMatchObject({ ok: false, status: 400 });
  expect(setPassword).toHaveBeenCalledTimes(1);
});

it("treats * literally: it never matches someone else's account", async () => {
  const db = world();
  await requestReset({ email: "*@example.com", scope: { business: "aaha" }, origin, clientAddress: null }, db as unknown as Admin);
  expect(fetch).not.toHaveBeenCalled();
});

it("does not claim other devices were signed out when that failed", async () => {
  const db = world();
  await requestReset({ email: "manager@example.com", scope: { business: "aaha" }, origin, clientAddress: null }, db as unknown as Admin);
  const token = linkToken(sentEmails()[0]);
  // Tried twice before the person is told.
  vi.mocked(signOutEverywhere).mockResolvedValueOnce(false).mockResolvedValueOnce(false);
  await expect(completeReset({ token, password: "a-new-password-1", scope: { business: "aaha" }, origin }, db as unknown as Admin)).resolves.toMatchObject({ ok: true, signedOutElsewhere: false });
  expect(signOutEverywhere).toHaveBeenCalledTimes(2);
  const notice = sentEmails().at(-1);
  expect(notice.text).toContain("Other devices may stay signed in");
  expect(notice.text).not.toContain("other devices were signed out");
});

it("password emails stop at their share of the day, leaving the rest for invoices", async () => {
  vi.stubEnv("EMAIL_DAILY_CAP", "4");
  const db = world();
  const now = new Date().toISOString();
  db.rows("email_log").push(...Array.from({ length: 2 }, () => ({ kind: "password_reset", status: "sent", created_at: now })));
  await requestReset({ email: "manager@example.com", scope: { business: "aaha" }, origin, clientAddress: null }, db as unknown as Admin);
  expect(fetch).not.toHaveBeenCalled();
  expect(db.rows("email_log").at(-1)).toMatchObject({ status: "skipped_limit", reason: "daily_cap" });
});

it("a second try at signing out counts as signed out", async () => {
  const db = world();
  await requestReset({ email: "manager@example.com", scope: { business: "aaha" }, origin, clientAddress: null }, db as unknown as Admin);
  const token = linkToken(sentEmails()[0]);
  vi.mocked(signOutEverywhere).mockClear().mockResolvedValueOnce(false);
  await expect(completeReset({ token, password: "a-new-password-1", scope: { business: "aaha" }, origin }, db as unknown as Admin)).resolves.toMatchObject({ ok: true, signedOutElsewhere: true });
  expect(signOutEverywhere).toHaveBeenCalledTimes(2);
});

it("counts every request per network address, including ones for unknown emails, before any lookup", async () => {
  const db = world();
  for (let i = 0; i < 20; i++) await requestReset({ email: `nobody${i}@example.com`, scope: { business: "aaha" }, origin, clientAddress: "198.51.100.7" }, db as unknown as Admin);
  expect(db.rows("password_reset_requests")).toHaveLength(20);
  await requestReset({ email: "manager@example.com", scope: { business: "aaha" }, origin, clientAddress: "198.51.100.7" }, db as unknown as Admin);
  expect(fetch).not.toHaveBeenCalled();
  // Requests without an address share one count instead of skipping it.
  await requestReset({ email: "manager@example.com", scope: { business: "aaha" }, origin, clientAddress: null }, db as unknown as Admin);
  expect(db.rows("password_reset_requests").at(-1)).toMatchObject({ request_hash: keyedHash("reset-ip", "unknown") });
});

it("cleans up old records on a sample of requests only", async () => {
  const db = world();
  const old = new Date(Date.now() - 40 * 86400_000).toISOString();
  db.rows("email_log").push({ kind: "test", status: "sent", created_at: old });
  await requestReset({ email: "nobody@example.com", scope: { business: "aaha" }, origin, clientAddress: null }, db as unknown as Admin, () => 0.9);
  expect(db.rows("email_log")).toHaveLength(1);
  await requestReset({ email: "nobody@example.com", scope: { business: "aaha" }, origin, clientAddress: null }, db as unknown as Admin, () => 0);
  expect(db.rows("email_log")).toHaveLength(0);
});

it("one business's password emails cannot use up another's", async () => {
  vi.stubEnv("EMAIL_PASSWORD_BUSINESS_DAILY_CAP", "2");
  const db = world();
  const now = new Date().toISOString();
  db.rows("email_log").push(...Array.from({ length: 2 }, () => ({ kind: "password_reset", business_id: "maple-id", status: "sent", created_at: now })));
  await requestReset({ email: "manager@example.com", scope: { business: "aaha" }, origin, clientAddress: null }, db as unknown as Admin);
  expect(sentEmails()).toHaveLength(1);
  db.rows("email_log").push({ kind: "password_reset", business_id: "aaha-id", status: "sent", created_at: now });
  vi.mocked(fetch).mockClear();
  await requestReset({ email: "manager@example.com", scope: { business: "aaha" }, origin, clientAddress: null }, db as unknown as Admin);
  expect(fetch).not.toHaveBeenCalled();
  expect(db.rows("email_log").at(-1)).toMatchObject({ business_id: "aaha-id", status: "skipped_limit", reason: "daily_cap" });
});

it("without a trusted address, the password-changed notice has no link", async () => {
  const db = world();
  await requestReset({ email: "manager@example.com", scope: { business: "aaha" }, origin, clientAddress: null }, db as unknown as Admin);
  const token = linkToken(sentEmails()[0]);
  vi.mocked(fetch).mockClear();
  await expect(completeReset({ token, password: "a-new-password-1", scope: { business: "aaha" }, origin: null }, db as unknown as Admin)).resolves.toMatchObject({ ok: true });
  const [notice] = sentEmails();
  expect(notice.subject).toBe("Your Aaha password was changed");
  expect(notice.html).not.toContain("<a href");
  expect(notice.html).not.toContain("aaha-logo.png");
});
