import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DELETE, PATCH } from "@/app/api/platform/businesses/[id]/route";
import { db, queryResult } from "@tests/mocks/supabase";
import { businessId } from "@tests/mocks/workspaces";

vi.mock("@/lib/supabase/server", () => ({ createSupabaseServer: vi.fn(() => db) }));

const url = `https://ops.example.test/api/platform/businesses/${businessId}`;
const context = { params: Promise.resolve({ id: businessId }) };

function request(method: string, action?: string, origin = "https://ops.example.test") {
  return new Request(url, {
    method,
    headers: { origin, "Content-Type": "application/json" },
    body: action === undefined ? undefined : JSON.stringify({ action }),
  });
}

beforeEach(() => {
  vi.stubEnv("APP_SURFACE", "platform");
  vi.stubEnv("PLATFORM_CONSOLE_ENABLED", "true");
  vi.stubEnv("PLATFORM_BUSINESS_LIFECYCLE_ENABLED", "true");
  db.auth.getUser.mockResolvedValue({ data: { user: { id: "platform-user" } }, error: null });
  db.rpc.mockImplementation(name => queryResult(name === "platform_is_administrator" ? true : { id: businessId }));
  db.from.mockReturnValue(queryResult({ slug: "example-business", status: "provisioning", isolation_ready: false }));
});
afterEach(() => vi.unstubAllEnvs());

it("requires a trusted origin and platform access before deletion", async () => {
  expect((await DELETE(request("DELETE", undefined, "https://other.test"), context)).status).toBe(403);
  db.rpc.mockReturnValue(queryResult(false));
  expect((await DELETE(request("DELETE"), context)).status).toBe(403);
  expect(db.rpc).not.toHaveBeenCalledWith("platform_delete_business", expect.anything());
});

it("deletes through the guarded RPC and reports a business with records as a conflict", async () => {
  expect((await DELETE(request("DELETE"), context)).ok).toBe(true);
  expect(db.rpc).toHaveBeenCalledWith("platform_delete_business", { p_business_id: businessId });
  db.rpc.mockImplementation(name => name === "platform_is_administrator"
    ? queryResult(true)
    : queryResult(null, { code: "55000", message: "private database detail" } as { message: string }));
  const blocked = await DELETE(request("DELETE"), context);
  expect(blocked.status).toBe(409);
  expect(JSON.stringify(await blocked.json())).not.toContain("private database detail");
});

it("deletes the business's sending domain at the email provider after the business is deleted", async () => {
  vi.stubEnv("RESEND_API_KEY", "re_test_key_123456");
  const fetch = vi.fn(async () => Response.json({ deleted: true }));
  vi.stubGlobal("fetch", fetch);
  db.from.mockImplementation(table => table === "email_senders"
    ? queryResult({ provider_domain_id: "4ef9a417-02e9-4d39-ad75-9611e0fcc33c", created_here: true })
    : queryResult({ slug: "example-business", status: "provisioning", isolation_ready: false }));
  expect((await DELETE(request("DELETE"), context)).ok).toBe(true);
  expect(fetch).toHaveBeenCalledWith("https://api.resend.com/domains/4ef9a417-02e9-4d39-ad75-9611e0fcc33c", expect.objectContaining({ method: "DELETE" }));
  vi.unstubAllGlobals();
});

it.each([["suspend", true], ["restore", false]])("validates and forwards access action %s", async (action, suspended) => {
  expect((await PATCH(request("PATCH", "purge"), context)).status).toBe(400);
  expect((await PATCH(request("PATCH", action), context)).ok).toBe(true);
  expect(db.rpc).toHaveBeenCalledWith("platform_set_business_access", {
    p_business_id: businessId,
    p_suspended: suspended,
  });
});

it("cancels only a business still in setup, and never Aaha (it was never in setup)", async () => {
  db.from.mockReturnValue(queryResult({ slug: "example-business", status: "active", isolation_ready: true }));
  const active = await DELETE(request("DELETE"), context);
  expect(active.status).toBe(409);
  expect((await active.json()).error).toMatch(/Suspend an active business instead/);
  db.from.mockReturnValue(queryResult({ slug: "aaha", status: "provisioning", isolation_ready: false }));
  expect((await DELETE(request("DELETE"), context)).status).toBe(409);
  db.from.mockReturnValue(queryResult(null));
  expect((await DELETE(request("DELETE"), context)).status).toBe(404);
  expect(db.rpc).not.toHaveBeenCalledWith("platform_delete_business", expect.anything());
});

it("deletes a suspended business with all its data only after its name is typed back", async () => {
  db.from.mockReturnValue(queryResult({ name: "Maple Foods", slug: "maple", status: "suspended", isolation_ready: true }));
  db.rpc.mockImplementation(name => queryResult(name === "platform_is_administrator" ? true : name === "platform_delete_suspended_business" ? ["receipts/a.jpg"] : null));
  const withName = (confirmName: unknown) => new Request(url, { method: "DELETE", headers: { origin: "https://ops.example.test", "Content-Type": "application/json" }, body: JSON.stringify({ confirmName }) });

  const unconfirmed = await DELETE(withName("Maple"), context);
  expect(unconfirmed.status).toBe(400);
  expect((await unconfirmed.json()).error).toMatch(/Type Maple Foods to confirm/);
  expect(db.rpc).not.toHaveBeenCalledWith("platform_delete_suspended_business", expect.anything());

  expect((await DELETE(withName(" maple foods "), context)).ok).toBe(true);
  expect(db.rpc).toHaveBeenCalledWith("platform_delete_suspended_business", { p_business_id: businessId });
  expect(db.rpc).not.toHaveBeenCalledWith("platform_delete_business", expect.anything());
});

it("deletes Aaha like any business once it is suspended and its name is typed back", async () => {
  db.from.mockReturnValue(queryResult({ name: "Aaha", slug: "aaha", status: "suspended", isolation_ready: true }));
  db.rpc.mockImplementation(name => queryResult(name === "platform_is_administrator" ? true : []));
  const response = await DELETE(new Request(url, { method: "DELETE", headers: { origin: "https://ops.example.test", "Content-Type": "application/json" }, body: JSON.stringify({ confirmName: "aaha" }) }), context);
  expect(response.ok).toBe(true);
  expect(db.rpc).toHaveBeenCalledWith("platform_delete_suspended_business", { p_business_id: businessId });
});

it("says a business must be suspended when a delete races a restore", async () => {
  db.from.mockReturnValue(queryResult({ name: "Maple Foods", slug: "maple", status: "active", isolation_ready: true }));
  const response = await DELETE(new Request(url, { method: "DELETE", headers: { origin: "https://ops.example.test", "Content-Type": "application/json" }, body: JSON.stringify({ confirmName: "Maple Foods" }) }), context);
  expect(response.status).toBe(409);
  expect((await response.json()).error).toMatch(/suspend it first/);
});
