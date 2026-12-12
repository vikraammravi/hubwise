import { beforeEach, expect, it, vi } from "vitest";
import { fakeTables } from "@tests/mocks/fake-tables";
import { db, queryResult } from "@tests/mocks/supabase";
import { createSupabaseAdmin } from "@/lib/supabase/admin";
import { addEmailDomain, getBusinessEmail, getEmailStatus, removeEmailDomain, setEmailReplyTo, setEmailSender, verifyEmailDomain } from "./email";
import { deliverEmail } from "@/server/notifications/deliver";

vi.mock("@/lib/supabase/server", () => ({ createSupabaseServer: vi.fn(async () => db) }));
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdmin: vi.fn() }));

const SHOP = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const resendDomain = (status: string, name = "aahastore.com", id = "dom_123") => ({ id, name, status, records: [{ record: "DKIM", name: "resend._domainkey", type: "TXT", value: "p=abc", status }] });
const request = (path: string, body: unknown, method = "POST", origin = "https://console.example") => new Request(`https://console.example${path}`, { method, body: JSON.stringify(body), headers: { origin, host: "console.example" } });
const post = (path: string, body: unknown, origin?: string) => request(path, body, "POST", origin);
let admin: ReturnType<typeof fakeTables>;
const senders = () => admin.rows("email_senders");
const ownerRow = (owner: string | null) => senders().find(row => (row.business_id ?? null) === owner);

beforeEach(() => {
  vi.stubEnv("APP_SURFACE", "platform");
  vi.stubEnv("PLATFORM_CONSOLE_ENABLED", "true");
  vi.stubEnv("RESEND_API_KEY", "re_full_access_key1");
  vi.stubEnv("EMAIL_FROM", "onboarding@resend.dev");
  admin = fakeTables({ businesses: [{ id: SHOP, name: "Shop" }, { id: OTHER, name: "Other" }] });
  vi.mocked(createSupabaseAdmin).mockReturnValue(admin as unknown as ReturnType<typeof createSupabaseAdmin>);
  db.auth.getUser.mockResolvedValue({ data: { user: { id: "admin", email: "admin@example.com" } }, error: null });
  // The administrator's session reads the same rows (RLS allows platform administrators).
  db.from.mockImplementation((name: string) => admin.from(name) as never);
  db.rpc.mockImplementation((name: string) => {
    if (name === "platform_is_administrator") return queryResult(true);
    if (name === "platform_email_summary") return queryResult({ sent_today: 3, week: [], businesses: [{ business_id: SHOP, sent_today: 2, sent_30d: 9, not_delivered_30d: 1, last_sent_at: "2026-12-04T15:00:00Z" }],
      sent_today_utc: 3, provider_quota: { month_used: 120, day_used: 9, observed_at: new Date().toISOString() } });
    if (name === "platform_email_business_summary") return queryResult({ days: [{ day: "2026-12-04", sent: 2, not_delivered: 1 }], week: [{ kind: "invoice_sent", status: "failed", reason: "rejected", count: 1, latest: "2026-12-04T15:00:00Z" }] });
    return queryResult(null);
  });
  // The server-only functions, with the same rules as the SQL.
  const tables = admin.rpc;
  admin.rpc = async (name: string, args: Record<string, unknown>) => {
    if (name !== "platform_save_email_sender" && name !== "platform_remove_email_sender") return tables(name, args);
    if (args.p_actor !== "admin") return { data: null, error: { message: "Platform access is required", code: "42501" } };
    const owner = (args.p_business_id ?? null) as string | null;
    const before = ownerRow(owner);
    if (name === "platform_remove_email_sender") {
      admin.tables.email_senders = senders().filter(row => row !== before);
      return { data: before ? { domain: before.domain } : null, error: null };
    }
    if (before && before.domain !== args.p_domain) return { data: null, error: { message: "Remove first", code: "55000" } };
    if (senders().some(row => row !== before && row.domain === args.p_domain)) return { data: null, error: { message: "duplicate", code: "23505" } };
    if (!args.p_keep_sender && args.p_sender_address && args.p_domain_status !== "verified") return { data: null, error: { message: "verify first", code: "22023" } };
    if (!before && !args.p_allow_insert) return { data: null, error: null };
    const row = { business_id: owner, domain: args.p_domain, provider_domain_id: args.p_provider_domain_id, domain_status: args.p_domain_status,
      sender_address: args.p_keep_sender && before ? before.sender_address : args.p_sender_address, checked_at: "2026-12-04T21:00:00Z" };
    if (before) Object.assign(before, row); else senders().push({ ...row, created_here: args.p_created_here });
    return { data: row, error: null };
  };
});

it("never stores the domain through the signed-in session", async () => {
  vi.mocked(fetch).mockImplementation(async (url, init) => String(url).endsWith("/domains") && init?.method === "GET" ? Response.json({ data: [] }) : Response.json(resendDomain("not_started")));
  await addEmailDomain(post("/api/platform/email/domain", { domain: "aahastore.com" }));
  expect(db.rpc).not.toHaveBeenCalledWith("platform_save_email_sender", expect.anything());
  expect(ownerRow(null)).toMatchObject({ domain: "aahastore.com" });
});

it("adds the Hubwise domain and returns its DNS records with the email status", async () => {
  vi.mocked(fetch).mockImplementation(async (url, init) => String(url).endsWith("/domains") && init?.method === "GET" ? Response.json({ data: [] }) : Response.json(resendDomain("not_started")));
  const response = await addEmailDomain(post("/api/platform/email/domain", { domain: " AahaStore.com. " }));
  const { email, domain } = await response.json();
  expect(domain).toMatchObject({ name: "aahastore.com", status: "not_started", sender: "notifications@aahastore.com" });
  expect(domain.records[0]).toMatchObject({ type: "TXT", name: "resend._domainkey" });
  expect(email).toMatchObject({ sender: "onboarding@resend.dev", senderSource: "setting", domainManagement: true, domain: { name: "aahastore.com" } });
});

it("gives a business its own domain, and its emails come from it while others use the Hubwise sender", async () => {
  senders().push({ business_id: null, domain: "hubwise.example", provider_domain_id: "dom_hub", domain_status: "verified", sender_address: "no-reply@hubwise.example", checked_at: null, created_here: true });
  vi.mocked(fetch).mockImplementation(async (url, init) => String(url).endsWith("/domains") && init?.method === "GET" ? Response.json({ data: [] }) : Response.json(resendDomain("verified")));
  const added = await (await addEmailDomain(post("/api/platform/email/domain", { domain: "aahastore.com", businessId: SHOP }))).json();
  expect(added.domain).toMatchObject({ name: "aahastore.com", status: "verified" });
  expect(added.email.domain).toMatchObject({ name: "hubwise.example" });
  // No sender to choose: a verified domain sends from notifications@<domain>.
  expect(added.domain).toMatchObject({ sender: "notifications@aahastore.com" });
  expect(added.email.businesses).toContainEqual(expect.objectContaining({ businessId: SHOP, sent30d: 9, domain: expect.objectContaining({ name: "aahastore.com", sender: "notifications@aahastore.com" }) }));

  vi.mocked(fetch).mockResolvedValue(Response.json({ id: "email-1" }));
  const message = { to: "me@example.com", subject: "s", html: "<p>h</p>", text: "t", fromName: "Shop" };
  await deliverEmail({ kind: "invoice_sent", businessId: SHOP, message }, admin as unknown as ReturnType<typeof createSupabaseAdmin>);
  await deliverEmail({ kind: "invoice_sent", businessId: OTHER, message }, admin as unknown as ReturnType<typeof createSupabaseAdmin>);
  const froms = vi.mocked(fetch).mock.calls.filter(([url]) => url === "https://api.resend.com/emails").map(([, init]) => JSON.parse(String(init?.body)).from);
  expect(froms).toEqual(["Shop <notifications@aahastore.com>", "Shop <no-reply@hubwise.example>"]);
});

it("refuses a second domain for an owner, and a domain another owner uses, before asking the provider", async () => {
  senders().push({ business_id: SHOP, domain: "aahastore.com", provider_domain_id: "dom_123", domain_status: "pending", sender_address: null, checked_at: null, created_here: true });
  expect((await addEmailDomain(post("/api/platform/email/domain", { domain: "other.example", businessId: SHOP }))).status).toBe(409);
  expect((await addEmailDomain(post("/api/platform/email/domain", { domain: "aahastore.com", businessId: OTHER }))).status).toBe(409);
  expect((await addEmailDomain(post("/api/platform/email/domain", { domain: "aahastore.com" }))).status).toBe(409);
  expect(fetch).not.toHaveBeenCalled();
});

it("removes a business's domain from the provider and the console, leaving the Hubwise domain", async () => {
  senders().push({ business_id: null, domain: "hubwise.example", provider_domain_id: "dom_hub", domain_status: "verified", sender_address: null, checked_at: null, created_here: true },
    { business_id: SHOP, domain: "aahaastore.com", provider_domain_id: "dom_typo", domain_status: "pending", sender_address: null, checked_at: null, created_here: true });
  vi.mocked(fetch).mockImplementation(async (url, init) => init?.method === "DELETE" ? Response.json({ deleted: true }) : Response.json(resendDomain("verified", "hubwise.example", "dom_hub")));
  const { domain } = await (await removeEmailDomain(request("/api/platform/email/domain", { businessId: SHOP }, "DELETE"))).json();
  expect(domain).toBeNull();
  expect(vi.mocked(fetch).mock.calls.some(([url, init]) => url === "https://api.resend.com/domains/dom_typo" && init?.method === "DELETE")).toBe(true);
  expect(senders().map(row => row.domain)).toEqual(["hubwise.example"]);
  expect((await removeEmailDomain(request("/api/platform/email/domain", { businessId: SHOP }, "DELETE"))).status).toBe(409);
});

it("only unlinks a domain that was already in the provider account, never deleting it there", async () => {
  vi.mocked(fetch).mockImplementation(async (url, init) => String(url).endsWith("/domains") && init?.method === "GET" ? Response.json({ data: [{ id: "dom_prod", name: "hubwise.example" }] }) : Response.json(resendDomain("verified", "hubwise.example", "dom_prod")));
  const { domain } = await (await addEmailDomain(post("/api/platform/email/domain", { domain: "hubwise.example" }))).json();
  expect(domain).toMatchObject({ name: "hubwise.example", createdHere: false });
  vi.mocked(fetch).mockClear();
  expect((await removeEmailDomain(request("/api/platform/email/domain", {}, "DELETE"))).status).toBe(200);
  expect(senders()).toEqual([]);
  expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
});

it("deletes a newly created provider domain when it cannot be recorded", async () => {
  vi.mocked(fetch).mockImplementation(async (url, init) => String(url).endsWith("/domains") && init?.method === "GET" ? Response.json({ data: [] }) : Response.json(resendDomain("not_started", "b.example", "dom_b")));
  // Another tab added a domain for the same owner between the check and the save.
  const original = admin.rpc;
  admin.rpc = async (name, args) => { if (name === "platform_save_email_sender") senders().push({ business_id: SHOP, domain: "a.example", provider_domain_id: "dom_a", domain_status: "pending", sender_address: null, checked_at: null, created_here: true }); admin.rpc = original; return original(name, args); };
  expect((await addEmailDomain(post("/api/platform/email/domain", { domain: "b.example", businessId: SHOP }))).status).toBe(409);
  expect(vi.mocked(fetch).mock.calls.some(([url, init]) => url === "https://api.resend.com/domains/dom_b" && init?.method === "DELETE")).toBe(true);
});

it("a status check racing a removal does not bring the domain back", async () => {
  senders().push({ business_id: SHOP, domain: "aahastore.com", provider_domain_id: "dom_123", domain_status: "pending", sender_address: null, checked_at: null, created_here: true });
  vi.mocked(fetch).mockImplementation(async () => { admin.tables.email_senders = []; return Response.json(resendDomain("verified")); });
  await getBusinessEmail(new Request(`https://console.example/api/platform/email/business?business=${SHOP}`));
  expect(senders()).toEqual([]);
});

it("removes a domain the provider no longer has", async () => {
  senders().push({ business_id: null, domain: "aahastore.com", provider_domain_id: "dom_gone", domain_status: "pending", sender_address: null, checked_at: null, created_here: true });
  vi.mocked(fetch).mockResolvedValue(Response.json({ message: "not found" }, { status: 404 }));
  expect((await removeEmailDomain(request("/api/platform/email/domain", {}, "DELETE"))).status).toBe(200);
  expect(senders()).toEqual([]);
});

it("stops using the domain even when the provider cannot remove its copy", async () => {
  senders().push({ business_id: null, domain: "aahastore.com", provider_domain_id: "dom_123", domain_status: "verified", sender_address: null, checked_at: null, created_here: true });
  vi.mocked(fetch).mockResolvedValue(Response.json({}, { status: 500 }));
  expect((await removeEmailDomain(request("/api/platform/email/domain", {}, "DELETE"))).status).toBe(200);
  expect(senders()).toEqual([]);
});

it("leaves the provider's copy alone when the console cannot record the removal", async () => {
  senders().push({ business_id: null, domain: "aahastore.com", provider_domain_id: "dom_123", domain_status: "verified", sender_address: null, checked_at: null, created_here: true });
  const original = admin.rpc;
  admin.rpc = async (name, args) => name === "platform_remove_email_sender" ? { data: null, error: { message: "failed", code: "XX000" } } : original(name, args);
  expect((await removeEmailDomain(request("/api/platform/email/domain", {}, "DELETE"))).status).toBe(503);
  expect(vi.mocked(fetch).mock.calls.some(([url, init]) => String(url).includes("/domains/dom_123") && init?.method === "DELETE")).toBe(false);
  expect(senders()).toHaveLength(1);
});

it("sends from the domain only once the provider says it is verified, with replies to the console's address", async () => {
  senders().push({ business_id: null, domain: "aahastore.com", provider_domain_id: "dom_123", domain_status: "pending", sender_address: null, checked_at: null, created_here: true });
  admin.tables.platform_email_settings = [{ id: true, reply_to_address: "owner@example.com" }];
  const message = { to: "me@example.com", subject: "s", html: "<p>h</p>", text: "t", fromName: "Hubwise" };
  const sends = () => vi.mocked(fetch).mock.calls.filter(([url]) => url === "https://api.resend.com/emails").map(([, init]) => JSON.parse(String(init?.body)));
  vi.mocked(fetch).mockResolvedValue(Response.json({ id: "email-1" }));
  await deliverEmail({ kind: "password_reset", businessId: null, message }, admin as unknown as ReturnType<typeof createSupabaseAdmin>);
  expect(sends()[0]).toMatchObject({ from: "Hubwise <onboarding@resend.dev>", reply_to: "owner@example.com" });

  vi.mocked(fetch).mockImplementation(async () => Response.json(resendDomain("verified")));
  const { email } = await (await verifyEmailDomain(post("/api/platform/email/domain/verify", {}))).json();
  expect(email).toMatchObject({ sender: "notifications@aahastore.com", senderSource: "console", replyTo: "owner@example.com" });

  vi.mocked(fetch).mockResolvedValue(Response.json({ id: "email-2" }));
  await deliverEmail({ kind: "invoice_sent", businessId: SHOP, message: { ...message, replyTo: "shop@example.com" } }, admin as unknown as ReturnType<typeof createSupabaseAdmin>);
  expect(sends()[1]).toMatchObject({ from: "Hubwise <notifications@aahastore.com>", reply_to: "shop@example.com" });
});

it("updates the reply-to address through the server-only function", async () => {
  const original = admin.rpc;
  const calls: Record<string, unknown>[] = [];
  admin.rpc = async (name, args) => {
    if (name !== "platform_set_email_reply_to") return original(name, args);
    calls.push(args);
    admin.tables.platform_email_settings = [{ id: true, reply_to_address: args.p_address }];
    return { data: args.p_address, error: null };
  };
  const { email } = await (await setEmailReplyTo(post("/api/platform/email/settings", { replyTo: " Owner@Example.com " }))).json();
  expect(calls).toEqual([{ p_actor: "admin", p_address: "owner@example.com" }]);
  expect(email.replyTo).toBe("owner@example.com");
  expect((await setEmailReplyTo(post("/api/platform/email/settings", { replyTo: "not an address" }))).status).toBe(400);
  expect((await setEmailReplyTo(post("/api/platform/email/settings", { replyTo: "x@example.com" }, "https://evil.example"))).status).toBe(403);
  expect(calls).toHaveLength(1);
});

it("a domain that stops being verified is paused, keeping the chosen sender for when it is verified again", async () => {
  senders().push({ business_id: null, domain: "aahastore.com", provider_domain_id: "dom_123", domain_status: "verified", sender_address: "no-reply@aahastore.com", checked_at: null, created_here: true });
  vi.mocked(fetch).mockImplementation(async () => Response.json(resendDomain("failed")));
  const { email } = await (await verifyEmailDomain(post("/api/platform/email/domain/verify", {}))).json();
  expect(email.domain).toMatchObject({ status: "failed", sender: "no-reply@aahastore.com" });
  expect(email.sender).toBe("onboarding@resend.dev");

  vi.mocked(fetch).mockImplementation(async () => Response.json(resendDomain("verified")));
  const again = await (await verifyEmailDomain(post("/api/platform/email/domain/verify", {}))).json();
  expect(again.email).toMatchObject({ sender: "no-reply@aahastore.com", senderSource: "console" });
});

it("saves a status change seen when a domain is opened, so emails stop using a domain whose DNS was removed", async () => {
  senders().push({ business_id: SHOP, domain: "aahastore.com", provider_domain_id: "dom_123", domain_status: "verified", sender_address: "no-reply@aahastore.com", checked_at: null, created_here: true });
  vi.mocked(fetch).mockImplementation(async () => Response.json(resendDomain("failed")));
  const { detail: { domain } } = await (await getBusinessEmail(new Request(`https://console.example/api/platform/email/business?business=${SHOP}`))).json();
  expect(domain).toMatchObject({ status: "failed", records: [expect.objectContaining({ type: "TXT" })] });
  expect(ownerRow(SHOP)).toMatchObject({ domain_status: "failed", sender_address: "no-reply@aahastore.com" });
});

it("lists per-business counts and domains without asking the provider for each business", async () => {
  senders().push({ business_id: OTHER, domain: "other.example", provider_domain_id: "dom_other", domain_status: "pending", sender_address: null, checked_at: null, created_here: true });
  const { email } = await (await getEmailStatus()).json();
  expect(email.businesses).toEqual(expect.arrayContaining([
    expect.objectContaining({ businessId: SHOP, sentToday: 2, sent30d: 9, notDelivered30d: 1, domain: null }),
    expect.objectContaining({ businessId: OTHER, sent30d: 0, domain: expect.objectContaining({ name: "other.example", status: "pending", records: null }) }),
  ]));
  expect(fetch).not.toHaveBeenCalled();
});

it.each([
  ["another site", () => addEmailDomain(post("/api/platform/email/domain", { domain: "aahastore.com" }, "https://evil.example")), 403],
  ["a bad domain", () => addEmailDomain(post("/api/platform/email/domain", { domain: "http://x" })), 400],
  ["a bad business", () => addEmailDomain(post("/api/platform/email/domain", { domain: "aahastore.com", businessId: "nope" })), 400],
  ["an unknown business", () => addEmailDomain(post("/api/platform/email/domain", { domain: "aahastore.com", businessId: "33333333-3333-4333-8333-333333333333" })), 404],
  ["no domain yet", () => verifyEmailDomain(post("/api/platform/email/domain/verify", {})), 409],
  ["removing from another site", () => removeEmailDomain(request("/api/platform/email/domain", {}, "DELETE", "https://evil.example")), 403],
])("refuses %s", async (_, call, status) => {
  expect((await call()).status).toBe(status);
  expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes("/domains"))).toBe(false);
});

it("is for platform administrators only", async () => {
  db.rpc.mockImplementation(() => queryResult(false));
  expect((await getEmailStatus()).status).toBe(403);
  expect((await addEmailDomain(post("/api/platform/email/domain", { domain: "aahastore.com" }))).status).toBe(403);
  expect((await removeEmailDomain(request("/api/platform/email/domain", {}, "DELETE"))).status).toBe(403);
  expect(fetch).not.toHaveBeenCalled();
});

it("reports the provider allowance from its last report and the plan limits", async () => {
  vi.stubEnv("EMAIL_MONTHLY_QUOTA", "50000");
  const { email } = await (await getEmailStatus()).json();
  expect(email.quota).toMatchObject({ monthLimit: 50000, monthUsed: 120, monthSource: "provider", dayLimit: 100, dayUsed: 9 });
});

it("gives one business's emails per day, issues and its domain with live records", async () => {
  senders().push({ business_id: SHOP, domain: "aahastore.com", provider_domain_id: "dom_123", domain_status: "pending", sender_address: null, checked_at: null, created_here: true });
  vi.mocked(fetch).mockResolvedValue(Response.json(resendDomain("pending")));
  const { detail } = await (await getBusinessEmail(new Request(`https://console.example/api/platform/email/business?business=${SHOP}`))).json();
  expect(db.rpc).toHaveBeenCalledWith("platform_email_business_summary", { p_business_id: SHOP });
  expect(detail).toMatchObject({ days: [{ day: "2026-12-04", sent: 2, notDelivered: 1 }], week: [expect.objectContaining({ reason: "rejected" })], domain: { name: "aahastore.com", records: [expect.objectContaining({ type: "TXT" })] } });
  expect((await getBusinessEmail(new Request("https://console.example/api/platform/email/business"))).status).toBe(400);
  expect((await getBusinessEmail(new Request("https://console.example/api/platform/email/business?business=33333333-3333-4333-8333-333333333333"))).status).toBe(404);
});

it("records the quota Resend reports after a send", async () => {
  vi.mocked(fetch).mockResolvedValue(Response.json({ id: "email-1" }, { headers: { "x-resend-monthly-quota": "121", "x-resend-daily-quota": "10" } }));
  await deliverEmail({ kind: "password_reset", businessId: null, message: { to: "me@example.com", subject: "s", html: "<p>h</p>", text: "t", fromName: "Hubwise" } }, admin as unknown as ReturnType<typeof createSupabaseAdmin>);
  expect(admin.rows("email_log").at(-1)).toMatchObject({ status: "sent", provider_month_used: 121, provider_day_used: 10 });
});

it("sends a business's emails from its mailbox at a verified domain, with replies back to that mailbox", async () => {
  senders().push({ business_id: SHOP, domain: "aahastore.com", provider_domain_id: "dom_123", domain_status: "pending", sender_address: null, checked_at: null, created_here: true });
  admin.tables.platform_email_settings = [{ id: true, reply_to_address: "owner@example.com" }];
  vi.mocked(fetch).mockImplementation(async () => Response.json(resendDomain("partially_verified")));
  const early = await setEmailSender(post("/api/platform/email/domain/sender", { businessId: SHOP, local: "orders" }));
  expect(early.status).toBe(409);
  expect(ownerRow(SHOP)).toMatchObject({ sender_address: null });

  vi.mocked(fetch).mockImplementation(async () => Response.json(resendDomain("verified")));
  expect((await setEmailSender(post("/api/platform/email/domain/sender", { businessId: SHOP, local: "bad address" }))).status).toBe(400);
  const { domain } = await (await setEmailSender(post("/api/platform/email/domain/sender", { businessId: SHOP, local: " Orders " }))).json();
  expect(domain).toMatchObject({ status: "verified", sender: "orders@aahastore.com" });

  const message = { to: "me@example.com", subject: "s", html: "<p>h</p>", text: "t", fromName: "Shop" };
  const sends = () => vi.mocked(fetch).mock.calls.filter(([url]) => url === "https://api.resend.com/emails").map(([, init]) => JSON.parse(String(init?.body)));
  vi.mocked(fetch).mockResolvedValue(Response.json({ id: "email-1" }));
  await deliverEmail({ kind: "password_reset", businessId: SHOP, message }, admin as unknown as ReturnType<typeof createSupabaseAdmin>);
  expect(sends()[0].from).toBe("Shop <orders@aahastore.com>");
  expect(sends()[0].reply_to).toBeUndefined();
  await deliverEmail({ kind: "invoice_sent", businessId: SHOP, message: { ...message, replyTo: "shop@example.com" } }, admin as unknown as ReturnType<typeof createSupabaseAdmin>);
  expect(sends()[1]).toMatchObject({ from: "Shop <orders@aahastore.com>", reply_to: "shop@example.com" });

  vi.mocked(fetch).mockImplementation(async () => Response.json(resendDomain("verified")));
  const reset = await (await setEmailSender(post("/api/platform/email/domain/sender", { businessId: SHOP, local: null }))).json();
  expect(reset.domain).toMatchObject({ sender: "notifications@aahastore.com" });
});
