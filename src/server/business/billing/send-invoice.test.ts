import { beforeEach, expect, it, vi } from "vitest";
import { fakeTables } from "@tests/mocks/fake-tables";
import { db, queryResult } from "@tests/mocks/supabase";
import { createSupabaseAdmin } from "@/lib/supabase/admin";
import { loadSessionProfile } from "@/features/workspaces/session";
import { POST } from "./send-invoice";

vi.mock("@/lib/supabase/server", () => ({ createSupabaseServer: vi.fn(async () => db) }));
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdmin: vi.fn() }));
vi.mock("@/features/workspaces/session", () => ({ loadSessionProfile: vi.fn() }));
vi.mock("@react-pdf/renderer", () => ({ renderToBuffer: vi.fn(async () => Buffer.from("%PDF")) }));
vi.mock("./InvoicePdfDocument", () => ({ InvoicePdfDocument: vi.fn(() => null) }));
vi.mock("./pdf-data", () => ({ loadInvoicePdf: vi.fn(async () => ({ number: "WK-11111111", branch: { name: "Brampton" }, period: { from: "2026-11-23", to: "2026-11-29" }, total: 113, lines: [] })) }));

const id = "11111111-1111-4111-8111-111111111111";
const business = { id: "ahaa-id", slug: "ahaa", name: "Ahaa", settings: { invoice_contact: { email: "accounts@aahastore.com" } } };
const request = (origin = "https://www.aahastore.com") => new Request(`https://www.aahastore.com/api/invoices/combined/${id}/send`, { method: "POST", headers: { origin, host: "www.aahastore.com" } });
const params = (kind = "combined") => ({ params: Promise.resolve({ kind, id }) });
const emails = () => vi.mocked(fetch).mock.calls.filter(([url]) => url === "https://api.resend.com/emails").map(([, init]) => JSON.parse(String(init?.body)));
let admin: ReturnType<typeof fakeTables>;

beforeEach(() => {
  vi.stubEnv("RESEND_API_KEY", "re_test_only_key_123");
  vi.stubEnv("EMAIL_FROM", "no-reply@aahastore.com");
  vi.stubEnv("BUSINESS_DEFAULT_HOSTS", "www.aahastore.com");
  vi.mocked(fetch).mockResolvedValue(Response.json({ id: "email-1" }));
  db.auth.getUser.mockResolvedValue({ data: { user: { id: "admin" } }, error: null });
  vi.mocked(loadSessionProfile).mockResolvedValue({ profile: { id: "admin", role: "CENTRAL_ADMIN", status: "active" }, business, error: null } as unknown as Awaited<ReturnType<typeof loadSessionProfile>>);
  db.from.mockReturnValue(queryResult({ location_id: "brampton" }));
  db.rpc.mockReturnValue(queryResult({ sent_at: "2026-11-30T15:00:00Z", published: true }));
  admin = fakeTables({
    business_memberships: [
      { business_id: "ahaa-id", user_id: "m1", role: "BRANCH_MANAGER", status: "active", location_id: "brampton" },
      { business_id: "ahaa-id", user_id: "m2", role: "BRANCH_MANAGER", status: "active", location_id: "brampton" },
      { business_id: "ahaa-id", user_id: "other-branch", role: "BRANCH_MANAGER", status: "active", location_id: "mississauga" },
      { business_id: "ahaa-id", user_id: "staff", role: "EMPLOYEE", status: "active", location_id: "brampton" },
      { business_id: "other-id", user_id: "elsewhere", role: "BRANCH_MANAGER", status: "active", location_id: "brampton" },
      { business_id: "ahaa-id", user_id: "gone", role: "BRANCH_MANAGER", status: "inactive", location_id: "brampton" },
    ],
    profiles: ["m1", "m2", "other-branch", "staff", "elsewhere", "gone"].map(user => ({ id: user, email: `${user}@example.com`, status: "active" })),
  });
  vi.mocked(createSupabaseAdmin).mockReturnValue(admin as unknown as ReturnType<typeof createSupabaseAdmin>);
});

it("sends the invoice, then emails each active manager of that branch separately with the PDF", async () => {
  const response = await POST(request(), params());
  expect(await response.json()).toEqual({ sentAt: "2026-11-30T15:00:00Z", emailed: 2, emailIssue: null });
  expect(db.rpc).toHaveBeenCalledWith("send_weekly_invoice_reporting", { p_invoice_id: id });
  const sent = emails();
  expect(sent.map(email => email.to)).toEqual([["m1@example.com"], ["m2@example.com"]]);
  expect(sent[0]).toMatchObject({
    from: "Ahaa <no-reply@aahastore.com>", reply_to: "accounts@aahastore.com", subject: "Invoice WK-11111111 from Ahaa",
    attachments: [{ filename: "WK-11111111.pdf", content: Buffer.from("%PDF").toString("base64"), content_type: "application/pdf" }],
  });
  expect(sent[0].text).toContain(`https://www.aahastore.com/aaha/branch/invoices/weekly/${id}`);
  expect(sent[0].text).toContain("CA$113.00");
  expect(admin.rows("email_log").map(row => row.kind)).toEqual(["invoice_sent", "invoice_sent"]);
});

it("sends no email when this call did not send the version (already sent, or another send got there first)", async () => {
  db.rpc.mockReturnValue(queryResult({ sent_at: "2026-11-30T15:00:00Z", published: false }));
  expect(await (await POST(request(), params())).json()).toEqual({ sentAt: "2026-11-30T15:00:00Z", emailed: 0, emailIssue: null });
  expect(fetch).not.toHaveBeenCalled();
});

it("a failed or missing email never undoes the send", async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ id: "email-1" })).mockResolvedValueOnce(new Response("{}", { status: 500 }));
  expect(await (await POST(request(), params())).json()).toMatchObject({ emailed: 1, emailIssue: "partial" });
  vi.stubEnv("RESEND_API_KEY", "");
  expect(await (await POST(request(), params())).json()).toMatchObject({ emailed: 0, emailIssue: "not_configured" });
  admin.rows("business_memberships").length = 0;
  expect(await (await POST(request(), params())).json()).toMatchObject({ emailed: 0, emailIssue: "no_recipients" });
  admin.fail("business_memberships");
  const failed = await POST(request(), params());
  expect(failed.status).toBe(200);
  expect(await failed.json()).toMatchObject({ sentAt: "2026-11-30T15:00:00Z", emailIssue: "failed" });
});

it("refuses other sites, branch managers and individual invoices; a refused send emails nobody", async () => {
  expect((await POST(request("https://evil.example"), params())).status).toBe(403);
  expect((await POST(request(), params("individual"))).status).toBe(400);
  vi.mocked(loadSessionProfile).mockResolvedValueOnce({ profile: { id: "m1", role: "BRANCH_MANAGER", status: "active" }, business, error: null } as unknown as Awaited<ReturnType<typeof loadSessionProfile>>);
  expect((await POST(request(), params())).status).toBe(403);
  db.rpc.mockReturnValue(queryResult(null, { message: "Resolve pending pickup approvals or returns before sending." }));
  const blocked = await POST(request(), params());
  expect(blocked.status).toBe(409);
  expect(await blocked.json()).toEqual({ error: "Resolve pending pickup approvals or returns before sending." });
  expect(fetch).not.toHaveBeenCalled();
});

it("refuses a tab still showing another business", async () => {
  const stale = new Request(`https://www.aahastore.com/api/invoices/combined/${id}/send`, { method: "POST", headers: { origin: "https://www.aahastore.com", host: "www.aahastore.com", "x-ahaa-expected-business-id": "other-id" } });
  const response = await POST(stale, params());
  expect(response.status).toBe(409);
  expect(db.rpc).not.toHaveBeenCalled();
});

it("says when today's email limit stopped the emails", async () => {
  vi.stubEnv("EMAIL_DAILY_CAP", "4");
  const now = new Date().toISOString();
  // A quarter of the day is kept for password emails, so invoices can use 3 of 4; 2 are already used.
  admin.rows("email_log").push(...Array.from({ length: 2 }, () => ({ kind: "invoice_sent", status: "sent", created_at: now })));
  expect(await (await POST(request(), params())).json()).toMatchObject({ emailed: 1, emailIssue: "daily_cap" });
  expect(admin.rows("email_log").at(-1)).toMatchObject({ status: "skipped_limit", reason: "daily_cap" });
});

it("an invoice contact address the email check refuses is left off rather than stopping the emails", async () => {
  vi.mocked(loadSessionProfile).mockResolvedValue({ profile: { id: "admin", role: "CENTRAL_ADMIN", status: "active" }, business: { ...business, settings: { invoice_contact: { email: "accounts@shop" } } }, error: null } as unknown as Awaited<ReturnType<typeof loadSessionProfile>>);
  expect(await (await POST(request(), params())).json()).toMatchObject({ emailed: 2, emailIssue: null });
  expect(emails()[0].reply_to).toBeUndefined();
});

it("replies about a business never go to Hubwise's reply address", async () => {
  admin.rows("platform_email_settings").push({ id: true, reply_to_address: "help@hubwise.example" });
  vi.mocked(loadSessionProfile).mockResolvedValue({ profile: { id: "admin", role: "CENTRAL_ADMIN", status: "active" }, business: { ...business, settings: {} }, error: null } as unknown as Awaited<ReturnType<typeof loadSessionProfile>>);
  expect(await (await POST(request(), params())).json()).toMatchObject({ emailed: 2 });
  expect(emails().every(email => email.reply_to === undefined)).toBe(true);
});
