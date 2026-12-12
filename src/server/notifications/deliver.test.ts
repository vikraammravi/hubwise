import { beforeEach, expect, it, vi } from "vitest";
import { fakeTables } from "@tests/mocks/fake-tables";
import { deliverEmail, recipientHash, torontoDayStart } from "./deliver";

vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdmin: vi.fn() }));
const message = { to: "Manager@Example.com", subject: "Hi", html: "<p>Hi</p>", text: "Hi", fromName: "Hubwise" };
type Admin = Parameters<typeof deliverEmail>[1];

beforeEach(() => {
  vi.stubEnv("RESEND_API_KEY", "re_test_only_key_123");
  vi.stubEnv("EMAIL_FROM", "no-reply@example.com");
});

it("sends and logs the outcome without the address", async () => {
  const db = fakeTables();
  vi.mocked(fetch).mockResolvedValue(Response.json({ id: "email-1" }));
  await expect(deliverEmail({ kind: "test", businessId: null, message }, db as unknown as Admin)).resolves.toEqual({ ok: true });
  expect(db.rows("email_log")).toEqual([expect.objectContaining({ kind: "test", status: "sent", reason: null, provider: "resend", provider_id: "email-1", recipient_hash: recipientHash("manager@example.com") })]);
  expect(JSON.stringify(db.rows("email_log"))).not.toContain("example.com");
});

it("stops at the daily cap and logs the skip", async () => {
  vi.stubEnv("EMAIL_DAILY_CAP", "2");
  const now = new Date().toISOString();
  const db = fakeTables({ email_log: [{ status: "sent", created_at: now }, { status: "sent", created_at: now }] });
  await expect(deliverEmail({ kind: "invoice_sent", businessId: "b1", message }, db as unknown as Admin)).resolves.toEqual({ ok: false, reason: "daily_cap" });
  expect(fetch).not.toHaveBeenCalled();
  expect(db.rows("email_log").at(-1)).toMatchObject({ status: "skipped_limit", reason: "daily_cap", business_id: "b1" });
});

it("logs not set up and provider failures", async () => {
  const db = fakeTables();
  vi.mocked(fetch).mockResolvedValue(new Response("{}", { status: 429 }));
  await expect(deliverEmail({ kind: "test", businessId: null, message }, db as unknown as Admin)).resolves.toEqual({ ok: false, reason: "limit_reached" });
  vi.stubEnv("RESEND_API_KEY", "");
  await expect(deliverEmail({ kind: "test", businessId: null, message }, db as unknown as Admin)).resolves.toEqual({ ok: false, reason: "not_configured" });
  expect(db.rows("email_log").map(row => [row.status, row.reason])).toEqual([["failed", "limit_reached"], ["not_configured", "not_configured"]]);
});

it("counts the day from midnight in Toronto", () => {
  expect(torontoDayStart(new Date("2026-12-04T03:00:00Z")).toISOString()).toBe("2026-12-03T05:00:00.000Z");
  expect(torontoDayStart(new Date("2026-07-04T12:00:00Z")).toISOString()).toBe("2026-07-04T04:00:00.000Z");
});
