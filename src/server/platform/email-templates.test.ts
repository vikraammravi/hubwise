import { beforeEach, expect, it, vi } from "vitest";
import { fakeTables } from "@tests/mocks/fake-tables";
import { db, queryResult } from "@tests/mocks/supabase";
import { getEmailTemplates, resetEmailTemplate, saveEmailTemplate } from "./email-templates";

vi.mock("@/lib/supabase/server", () => ({ createSupabaseServer: vi.fn(async () => db) }));

const SHOP = "11111111-1111-4111-8111-111111111111";
const content = { subject: "Reset your {business} password", heading: "Reset", body: "Works for {minutes} minutes.", button: "Reset", footer: "" };
const request = (method: string, body?: unknown, origin = "https://console.example", query = "") =>
  new Request(`https://console.example/api/platform/email/templates${query}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { origin, host: "console.example" } });
let tables: ReturnType<typeof fakeTables>;
let administrator: boolean;
const templates = () => tables.rows("email_templates");

beforeEach(() => {
  vi.stubEnv("APP_SURFACE", "platform");
  vi.stubEnv("PLATFORM_CONSOLE_ENABLED", "true");
  administrator = true;
  tables = fakeTables({ email_templates: [{ business_id: null, kind: "invoice_sent", ...content, body: "Total {total}", updated_at: "2026-12-05T10:00:00Z" }] });
  db.auth.getUser.mockResolvedValue({ data: { user: { id: "admin", email: "admin@example.com" } }, error: null });
  db.from.mockImplementation((name: string) => tables.from(name) as never);
  // The two functions, with the same rules as the SQL.
  db.rpc.mockImplementation((name: string, args: Record<string, unknown> = {}) => {
    if (name === "platform_is_administrator") return queryResult(administrator);
    const owner = (args.p_business_id ?? null) as string | null;
    const mine = (row: Record<string, unknown>) => (row.business_id ?? null) === owner && row.kind === args.p_kind;
    if (name === "platform_save_email_template") {
      const fields = { subject: args.p_subject, heading: args.p_heading, body: args.p_body, button: args.p_button, footer: args.p_footer, updated_at: "2026-12-05T12:00:00Z" };
      const before = templates().find(mine);
      if (before) Object.assign(before, fields); else templates().push({ business_id: owner, kind: args.p_kind, ...fields });
      return queryResult(fields);
    }
    if (name === "platform_reset_email_template") {
      const before = templates().length;
      tables.tables.email_templates = templates().filter(row => !mine(row));
      return queryResult(templates().length < before);
    }
    return queryResult(null);
  });
});

it("lists the defaults, and a business's own words with the default each falls back to", async () => {
  templates().push({ business_id: SHOP, kind: "password_reset", ...content, updated_at: "2026-12-05T11:00:00Z" });
  const defaults = await (await getEmailTemplates(request("GET"))).json();
  expect(defaults.templates.map((entry: { kind: string; own: unknown }) => [entry.kind, !!entry.own])).toEqual([["password_reset", false], ["password_changed", false], ["invoice_sent", true]]);

  const shop = (await (await getEmailTemplates(request("GET", undefined, undefined, `?business=${SHOP}`))).json()).templates;
  expect(shop[0]).toEqual({ kind: "password_reset", own: content, shared: null, updatedAt: "2026-12-05T11:00:00Z" });
  expect(shop[2]).toMatchObject({ kind: "invoice_sent", own: null, shared: { body: "Total {total}" }, updatedAt: null });
});

it("saves after the same checks as the editor, then updates in place", async () => {
  const saved = await saveEmailTemplate(request("POST", { businessId: SHOP, kind: "password_reset", ...content, subject: "  Reset {business}  " }));
  expect(saved.status).toBe(200);
  expect((await saved.json()).templates[0].own.subject).toBe("Reset {business}");
  await saveEmailTemplate(request("POST", { businessId: SHOP, kind: "password_reset", ...content }));
  expect(templates().filter(row => row.business_id === SHOP)).toHaveLength(1);
  expect(templates().find(row => row.business_id === SHOP)?.subject).toBe(content.subject);
});

it("refuses bad templates without touching the database", async () => {
  const unknown = await saveEmailTemplate(request("POST", { kind: "password_reset", ...content, body: "Total {total}" }));
  expect(unknown.status).toBe(400);
  expect((await unknown.json()).error).toBe("Body: {total} is not available in this email.");
  expect((await saveEmailTemplate(request("POST", { kind: "welcome", ...content }))).status).toBe(400);
  expect((await saveEmailTemplate(request("POST", { businessId: "not-a-business", kind: "password_reset", ...content }))).status).toBe(400);
  expect((await saveEmailTemplate(request("POST", { kind: "password_reset", ...content, body: "x".repeat(9000) }))).status).toBe(413);
  expect(db.rpc).not.toHaveBeenCalledWith("platform_save_email_template", expect.anything());
});

it("only takes changes from the console's own pages and its administrators", async () => {
  expect((await saveEmailTemplate(request("POST", { kind: "password_reset", ...content }, "https://evil.example"))).status).toBe(403);
  expect((await resetEmailTemplate(request("DELETE", { kind: "invoice_sent" }, "https://evil.example"))).status).toBe(403);
  administrator = false;
  expect((await getEmailTemplates(request("GET"))).status).toBe(403);
  expect((await saveEmailTemplate(request("POST", { kind: "password_reset", ...content }))).status).toBe(403);
  expect(templates()).toHaveLength(1);
});

it("resets one template back to what it falls back to", async () => {
  templates().push({ business_id: SHOP, kind: "invoice_sent", ...content, body: "Own {total}", updated_at: "2026-12-05T11:00:00Z" });
  const reset = await (await resetEmailTemplate(request("DELETE", { businessId: SHOP, kind: "invoice_sent" }))).json();
  expect(reset.templates[2]).toMatchObject({ own: null, shared: { body: "Total {total}" } });
  expect(templates()).toEqual([expect.objectContaining({ business_id: null, kind: "invoice_sent" })]);
});

it("explains a missing migration", async () => {
  tables.fail("email_templates");
  const response = await getEmailTemplates(request("GET"));
  expect(response.status).toBe(503);
  expect((await response.json()).error).toMatch(/migration/);
});
