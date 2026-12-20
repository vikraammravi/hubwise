import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { db, queryResult } from "@tests/mocks/supabase";
import { adminWorkspace, businessId, businessWorkspace, otherBusinessId, workspaceProfile } from "@tests/mocks/workspaces";
import { proxy } from "./proxy";
vi.mock("@supabase/ssr", () => ({ createServerClient: vi.fn(() => db) }));
vi.mock("@/lib/supabase/env", () => ({ SUPABASE_URL: "https://test.supabase.co", SUPABASE_KEY: "test-public-key", SUPABASE_CONFIGURED: true }));
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_BUSINESS_WORKSPACES_ENABLED", "true");
  vi.stubEnv("OPERATIONS_APP_ORIGIN", undefined);
  db.auth.getUser.mockResolvedValue({ data: { user: { id: workspaceProfile.id } }, error: null });
  db.rpc.mockReturnValue(queryResult(businessWorkspace));
});
it("uses the selected membership role, never an admin role from another business", async () => {
  db.from.mockReturnValue(queryResult(adminWorkspace.profile));
  const response = await proxy(new NextRequest("https://app.test/admin/users", { headers: { cookie: `aaha_business=${businessId}` } }));
  expect(response.headers.get("location")).toBe("https://app.test/test-business/branch/home");
  expect(createServerClient).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ global: { headers: { "x-business-id": businessId } } }));
  expect(db.from).not.toHaveBeenCalled();
});
it("retains the login and requests workspace selection when context is missing", async () => {
  db.rpc.mockReturnValue(queryResult(null, { message: "Choose a workspace" }));
  const response = await proxy(new NextRequest("https://app.test/admin/users"));
  expect(response.headers.get("location")).toBe("https://app.test/workspaces");
  expect(db.auth.signOut).not.toHaveBeenCalled();
});
it("allows an authenticated chooser to recover from an invalid cookie", async () => {
  const response = await proxy(new NextRequest("https://app.test/workspaces", { headers: { cookie: "aaha_business=invalid" } }));
  expect(response.headers.get("location")).toBeNull();
  expect(db.rpc).not.toHaveBeenCalled();
});
it.each(["/workspaces", "/login?next=/workspaces"])("hides the workspace chooser entry while signed out at %s", async (path) => {
  db.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
  const response = await proxy(new NextRequest(`https://app.test${path}`, { headers: { cookie: `aaha_business=${businessId}` } }));
  expect(response.status).toBe(404);
  expect(response.headers.get("location")).toBeNull();
});
it("keeps the workspace chooser available after sign-in", async () => {
  const response = await proxy(new NextRequest("https://app.test/login?next=/workspaces"));
  expect(response.headers.get("location")).toBe("https://app.test/workspaces");
});
it("preserves the existing route authorization while business mode is disabled", async () => {
  vi.stubEnv("NEXT_PUBLIC_BUSINESS_WORKSPACES_ENABLED", "false");
  db.from.mockReturnValue(queryResult(adminWorkspace.profile));
  const response = await proxy(new NextRequest("https://app.test/admin/users"));
  expect(response.headers.get("location")).toBeNull();
  expect(db.rpc).not.toHaveBeenCalled();
  const scoped = await proxy(new NextRequest("https://app.test/aaha/admin/users"));
  expect(scoped.headers.get("x-middleware-rewrite")).toBeNull();
});
it("keeps the platform console unavailable by default", async () => {
  vi.stubEnv("PLATFORM_CONSOLE_ENABLED", "false");
  expect((await proxy(new NextRequest("https://app.test/superadmin"))).status).toBe(404);
});
it("authorizes platform access independently of customer selection and role", async () => {
  vi.stubEnv("APP_SURFACE", "platform");
  vi.stubEnv("PLATFORM_CONSOLE_ENABLED", "true");
  db.rpc.mockReturnValue(queryResult(true));
  const response = await proxy(new NextRequest("https://app.test/superadmin", { headers: { cookie: "aaha_business=invalid" } }));
  expect(response.status).toBe(200);
  expect(db.rpc).toHaveBeenCalledWith("platform_is_administrator");
  expect(db.from).not.toHaveBeenCalled();
});
it("does not treat a customer admin as a platform admin", async () => {
  vi.stubEnv("APP_SURFACE", "platform");
  vi.stubEnv("PLATFORM_CONSOLE_ENABLED", "true");
  db.rpc.mockReturnValue(queryResult(false));
  expect((await proxy(new NextRequest("https://app.test/superadmin"))).status).toBe(403);
});
it("keeps business pages and APIs unavailable on the platform deployment", async () => {
  vi.stubEnv("APP_SURFACE", "platform");
  for (const path of ["/admin/orders", "/branch/home", "/employee/inventory", "/workspaces", "/api/admin/branch-users", "/api/receipts", "/api/invoices/order/id/pdf", "/admin/orders/id.pdf"]) {
    expect((await proxy(new NextRequest(`https://app.test${path}`))).status).toBe(404);
  }
  expect(db.auth.getUser).not.toHaveBeenCalled();
});
it("keeps platform pages, login and APIs unavailable on the business deployment even if the console flag is set", async () => {
  vi.stubEnv("APP_SURFACE", "business");
  vi.stubEnv("PLATFORM_CONSOLE_ENABLED", "true");
  for (const path of ["/superadmin", "/login?next=/superadmin", "/api/platform/businesses"]) expect((await proxy(new NextRequest(`https://app.test${path}`))).status).toBe(404);
});
it.each(["GET", "HEAD"])("sends an exact business /superadmin %s request to Operations without forwarding query state", async method => {
  vi.stubEnv("APP_SURFACE", "business");
  vi.stubEnv("OPERATIONS_APP_ORIGIN", "https://operations.test");
  const response = await proxy(new NextRequest("https://app.test/superadmin?next=%2Fbranch%2Fhome&token=demo", { method }));
  expect(response.status).toBe(307);
  expect(response.headers.get("location")).toBe("https://operations.test/superadmin");
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(db.auth.getUser).not.toHaveBeenCalled();
});
it.each([
  undefined,
  "malformed",
  "https://app.test",
  "https://operations.test/unexpected",
  "https://operations.test?unexpected=1",
  "https://name:secret@operations.test",
  "http://operations.test",
])("keeps business /superadmin unavailable with invalid or same-origin configuration %s", async origin => {
  vi.stubEnv("APP_SURFACE", "business");
  vi.stubEnv("OPERATIONS_APP_ORIGIN", origin);
  const response = await proxy(new NextRequest("https://app.test/superadmin"));
  expect(response.status).toBe(404);
  expect(response.headers.get("location")).toBeNull();
});
it("does not expose nested Operations pages, API routes, or non-navigation actions on the business deployment", async () => {
  vi.stubEnv("APP_SURFACE", "business");
  vi.stubEnv("OPERATIONS_APP_ORIGIN", "https://operations.test");
  for (const request of [
    new NextRequest("https://app.test/superadmin/businesses"),
    new NextRequest("https://app.test/api/platform/businesses"),
    new NextRequest("https://app.test/login?next=/superadmin"),
    new NextRequest("https://app.test/superadmin", { method: "POST" }),
  ]) {
    const response = await proxy(request);
    expect(response.status).toBe(404);
    expect(response.headers.get("location")).toBeNull();
  }
});
it("uses /superadmin as the operations entry and /hubwise as its sign-in", async () => {
  vi.stubEnv("APP_SURFACE", "platform");
  vi.stubEnv("PLATFORM_CONSOLE_ENABLED", "true");
  vi.stubEnv("OPERATIONS_APP_ORIGIN", "https://operations.test");
  db.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
  expect((await proxy(new NextRequest("https://app.test/"))).headers.get("location")).toBe("https://app.test/superadmin");
  // The reset API serves both apps; the console answers only for console accounts.
  for (const path of ["/hubwise", "/hubwise/forgot-password", "/hubwise/set-password?flow=reset", "/hubwise?reset=1", "/api/password-reset", "/api/password-reset/complete"]) {
    const response = await proxy(new NextRequest(`https://app.test${path}`));
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  }
  expect((await proxy(new NextRequest("https://app.test/superadmin"))).headers.get("location")).toBe("https://app.test/hubwise");
});
it("moves older console addresses to /hubwise, keeping notices", async () => {
  vi.stubEnv("APP_SURFACE", "platform");
  vi.stubEnv("PLATFORM_CONSOLE_ENABLED", "true");
  db.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
  const moves: [string, string][] = [
    ["/login", "/hubwise"],
    ["/login?next=/superadmin", "/hubwise"],
    ["/login?next=/superadmin&reset=1", "/hubwise?reset=1"],
    ["/login?next=/admin", "/hubwise"],
    ["/forgot-password?next=/superadmin&error=invalid_link", "/hubwise/forgot-password?error=invalid_link"],
    ["/forgot-password", "/hubwise/forgot-password"],
    ["/set-password?flow=reset", "/hubwise/set-password?flow=reset"],
  ];
  for (const [from, to] of moves) expect((await proxy(new NextRequest(`https://app.test${from}`))).headers.get("location")).toBe(`https://app.test${to}`);
});
it("never sends a signed-in business user from the console sign-in to business pages", async () => {
  vi.stubEnv("APP_SURFACE", "platform");
  vi.stubEnv("PLATFORM_CONSOLE_ENABLED", "true");
  db.rpc.mockImplementation((name: string) => queryResult(name === "platform_is_administrator" ? false : businessWorkspace));
  const response = await proxy(new NextRequest("https://app.test/hubwise"));
  expect(response.status).toBe(200);
  expect(response.headers.get("location")).toBeNull();
  db.rpc.mockImplementation((name: string) => queryResult(name === "platform_is_administrator" ? true : businessWorkspace));
  expect((await proxy(new NextRequest("https://app.test/hubwise"))).headers.get("location")).toBe("https://app.test/superadmin");
});
it("keeps bare login unavailable on the business app and protects against external continuations", async () => {
  vi.stubEnv("APP_SURFACE", "business");
  for (const path of ["/login", "/login?next=https://foreign.test", "/login?next=%2F%2Fforeign.test"]) {
    const response = await proxy(new NextRequest(`https://app.test${path}`));
    expect(response.status).toBe(404);
    expect(response.headers.get("location")).toBeNull();
  }
  expect(db.auth.getUser).not.toHaveBeenCalled();
});
it("opens the legacy Aaha entry at the root, but never at a bare /login", async () => {
  vi.stubEnv("APP_SURFACE", "business");
  vi.stubEnv("BUSINESS_DEFAULT_SLUG", "ahaa");
  const response = await proxy(new NextRequest("https://app.test/"));
  expect(response.status).toBe(307);
  expect(response.headers.get("location")).toBe("https://app.test/aaha");
  expect(response.headers.get("cache-control")).toContain("no-store");
  for (const path of ["/login", "/login?reset=1", "/login?activated=1"]) {
    const login = await proxy(new NextRequest(`https://app.test${path}`));
    expect(login.status).toBe(404);
    expect(login.headers.get("location")).toBeNull();
  }
  expect(db.auth.getUser).not.toHaveBeenCalled();
});
it("opens Aaha by default only on its own domain, never on the shared Hubwise address", async () => {
  vi.stubEnv("APP_SURFACE", "business");
  vi.stubEnv("BUSINESS_DEFAULT_SLUG", "ahaa");
  vi.stubEnv("BUSINESS_DEFAULT_HOSTS", "www.aahastore.com, aahastore.com");
  db.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
  expect((await proxy(new NextRequest("https://WWW.aahastore.com/"))).headers.get("location")).toBe("https://www.aahastore.com/aaha");
  expect((await proxy(new NextRequest("https://aahastore.com/login"))).status).toBe(404);
  expect((await proxy(new NextRequest("https://hubwise-app.vercel.app/"))).headers.get("location")).toBeNull();
  expect((await proxy(new NextRequest("https://hubwise-app.vercel.app/login"))).status).toBe(404);
  const business = await proxy(new NextRequest("https://hubwise-app.vercel.app/test-business"));
  expect(business.status).toBe(200);
  expect(business.headers.get("location")).toBeNull();
});
it("forwards Aaha's pages on the shared Hubwise address to its own domain", async () => {
  vi.stubEnv("APP_SURFACE", "business");
  vi.stubEnv("BUSINESS_DEFAULT_SLUG", "ahaa");
  vi.stubEnv("BUSINESS_DEFAULT_HOSTS", "www.aahastore.com,aahastore.com");
  db.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
  for (const path of ["/aaha", "/aaha/admin/home?tab=1"]) {
    const response = await proxy(new NextRequest(`https://hubwise-app.vercel.app${path}`));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(`https://www.aahastore.com${path}`);
  }
  for (const path of ["/aaha", "/aahaa", "/test-business"]) {
    expect((await proxy(new NextRequest(`https://www.aahastore.com${path}`))).headers.get("location")).toBeNull();
  }
  expect((await proxy(new NextRequest("https://hubwise-app.vercel.app/aahaa"))).headers.get("location")).toBeNull();
  expect((await proxy(new NextRequest("https://hubwise-app.vercel.app/test-business"))).headers.get("location")).toBeNull();
});
it("leaves explicit login and recovery destinations in charge on the Aaha deployment", async () => {
  vi.stubEnv("APP_SURFACE", "business");
  vi.stubEnv("BUSINESS_DEFAULT_SLUG", "ahaa");
  db.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
  const contextual = await proxy(new NextRequest("https://app.test/login?next=/other-business&reset=1"));
  expect(contextual.headers.get("location")).toBe("https://app.test/other-business?reset=1");
  const response = await proxy(new NextRequest("https://app.test/login?next=/branch/home"));
  expect(response.status).toBe(200);
  expect(response.headers.get("location")).toBeNull();
  // Recovery opened from a business moves under that business's address.
  expect((await proxy(new NextRequest("https://app.test/forgot-password?next=/other-business"))).headers.get("location")).toBe("https://app.test/other-business/forgot-password");
});
it("moves shared sign-in help pages under the business address when the business is known", async () => {
  vi.stubEnv("APP_SURFACE", "business");
  vi.stubEnv("BUSINESS_DEFAULT_SLUG", "ahaa");
  vi.stubEnv("BUSINESS_DEFAULT_HOSTS", "www.aahastore.com");
  db.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
  const moves: [string, string | null][] = [
    ["https://www.aahastore.com/forgot-password?error=invalid_link", "https://www.aahastore.com/aaha/forgot-password?error=invalid_link"],
    ["https://www.aahastore.com/set-password?flow=reset", "https://www.aahastore.com/aaha/set-password?flow=reset"],
    ["https://hubwise-app.vercel.app/forgot-password?next=/test-business", "https://hubwise-app.vercel.app/test-business/forgot-password"],
    ["https://hubwise-app.vercel.app/forgot-password", null],
    ["https://hubwise-app.vercel.app/set-password?flow=reset", null],
  ];
  for (const [from, to] of moves) {
    const response = await proxy(new NextRequest(from));
    expect(response.headers.get("location")).toBe(to);
    if (to) expect(response.headers.get("cache-control")).toContain("no-store");
  }
  for (const path of ["/test-business/forgot-password", "/test-business/set-password", "/test-business/invite"]) {
    const response = await proxy(new NextRequest(`https://hubwise-app.vercel.app${path}`));
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  }
  const invite = await proxy(new NextRequest("https://hubwise-app.vercel.app/test-business/invite"));
  expect(invite.headers.get("referrer-policy")).toBe("no-referrer");
  expect(invite.headers.get("cache-control")).toContain("no-store");
});
it("keeps the console's sign-in pages off the business app", async () => {
  vi.stubEnv("APP_SURFACE", "business");
  for (const path of ["/hubwise", "/hubwise/forgot-password", "/hubwise/set-password"]) expect((await proxy(new NextRequest(`https://app.test${path}`))).status).toBe(404);
});
it("keeps a reset's set-password page on the host the email link opened, then forwards the sign-in", async () => {
  vi.stubEnv("APP_SURFACE", "business");
  vi.stubEnv("BUSINESS_DEFAULT_SLUG", "ahaa");
  vi.stubEnv("BUSINESS_DEFAULT_HOSTS", "www.aahastore.com");
  db.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
  expect((await proxy(new NextRequest("https://hubwise-app.vercel.app/aaha/set-password?flow=reset"))).headers.get("location")).toBeNull();
  expect((await proxy(new NextRequest("https://hubwise-app.vercel.app/aaha?reset=1"))).headers.get("location")).toBe("https://www.aahastore.com/aaha?reset=1");
  expect((await proxy(new NextRequest("https://hubwise-app.vercel.app/aaha/forgot-password"))).headers.get("location")).toBe("https://www.aahastore.com/aaha/forgot-password");
});
it("keeps business sign-in help pages off the console", async () => {
  vi.stubEnv("APP_SURFACE", "platform");
  for (const path of ["/test-business/forgot-password", "/test-business/set-password", "/test-business/invite"]) {
    expect((await proxy(new NextRequest(`https://app.test${path}`))).status).toBe(404);
  }
});
it("keeps Operations separate even if a default business is configured", async () => {
  vi.stubEnv("APP_SURFACE", "platform");
  vi.stubEnv("BUSINESS_DEFAULT_SLUG", "ahaa");
  const entry = await proxy(new NextRequest("https://app.test/"));
  expect(entry.headers.get("location")).toBe("https://app.test/superadmin");
  db.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
  const login = await proxy(new NextRequest("https://app.test/hubwise"));
  expect(login.status).toBe(200);
  expect(login.headers.get("location")).toBeNull();
});
it.each(["", "login", "https://foreign.test"])("ignores an unset or invalid default business %s", async slug => {
  vi.stubEnv("APP_SURFACE", "business");
  vi.stubEnv("BUSINESS_DEFAULT_SLUG", slug);
  expect((await proxy(new NextRequest("https://app.test/login"))).status).toBe(404);
  expect((await proxy(new NextRequest("https://app.test/"))).headers.get("location")).toBeNull();
});
it("does not redirect to a named business when workspace routing is disabled", async () => {
  vi.stubEnv("APP_SURFACE", "business");
  vi.stubEnv("BUSINESS_DEFAULT_SLUG", "ahaa");
  vi.stubEnv("NEXT_PUBLIC_BUSINESS_WORKSPACES_ENABLED", "false");
  expect((await proxy(new NextRequest("https://app.test/login"))).status).toBe(404);
  expect((await proxy(new NextRequest("https://app.test/"))).headers.get("location")).toBeNull();
});
it("keeps direct business sign-in at the business address", async () => {
  db.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
  const response = await proxy(new NextRequest("https://app.test/test-business"));
  expect(response.status).toBe(200);
  expect(response.headers.get("location")).toBeNull();
});
it.each(["/b", "/b/ahaa", "/b/aaha", "/b/ahaaa", "/b/another-tenant", "/b/login", "/login?next=%2Fb%2Fahaa"])(
  "rejects the retired business address %s before loading any session",
  async path => {
    const response = await proxy(new NextRequest(`https://app.test${path}`, { headers: { cookie: "aaha_business=invalid" } }));
    expect(response.status).toBe(404);
    expect(response.headers.get("location")).toBeNull();
    expect(db.auth.getUser).not.toHaveBeenCalled();
  },
);
it("supports contextual sign-in via the current business address", async () => {
  const response = await proxy(new NextRequest("https://app.test/login?next=%2Faaha"));
  expect(response.headers.get("location")).toBe("https://app.test/aaha");
});
it("lets a signed-in user reach the business entry without trusting an old selection", async () => {
  const response = await proxy(new NextRequest("https://app.test/test-business", { headers: { cookie: "aaha_business=invalid" } }));
  expect(response.status).toBe(200);
  expect(db.rpc).not.toHaveBeenCalled();
});
it("allows signed-out users to continue to protected pages or recover without a redirect loop from a stale cookie", async () => {
  db.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
  const protectedPage = await proxy(new NextRequest("https://app.test/branch/inventory", { headers: { cookie: "aaha_business=invalid" } }));
  expect(protectedPage.headers.get("location")).toBe("https://app.test/login?next=%2Fbranch%2Finventory");
  const response = await proxy(new NextRequest("https://app.test/login?next=/branch/inventory", { headers: { cookie: "aaha_business=invalid" } }));
  expect(response.status).toBe(200);
  expect(response.headers.get("location")).toBeNull();
});
it("does not expose business entry on the platform deployment", async () => {
  vi.stubEnv("APP_SURFACE", "platform");
  for (const path of ["/test-business", "/b/test-business", "/aaha/admin", "/aaha/branch/inventory"]) {
    expect((await proxy(new NextRequest(`https://app.test${path}`))).status).toBe(404);
  }
});

it.each([
  ["/aaha/admin", "/aaha/admin"],
  ["/aaha/branch", "/aaha/branch"],
  ["/aaha/admin/invoices?tab=combined&_rsc=internal", "/aaha/admin/invoices?tab=combined"],
  ["/aaha/branch/inventory?next=https://foreign.test", "/aaha/branch/inventory"],
])("serves branded sign-in at %s with a safe continuation", async (path, continuation) => {
  db.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
  const response = await proxy(new NextRequest(`https://app.test${path}`, { headers: { cookie: "aaha_business=invalid" } }));
  const target = new URL(response.headers.get("x-middleware-rewrite")!);
  expect(response.headers.get("location")).toBeNull();
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(target.pathname).toBe("/aaha");
  expect(target.searchParams.get("next")).toBe(continuation);
  expect(db.rpc).not.toHaveBeenCalled();
});

it.each([
  ["CENTRAL_ADMIN", "/aaha/admin/invoices?tab=combined", "/admin/invoices?tab=combined"],
  ["BRANCH_MANAGER", "/aaha/branch/inventory", "/branch/inventory"],
  ["BRANCH_EMPLOYEE", "/aaha/branch/inventory", "/employee/inventory"],
] as const)("serves a signed-in %s from the implementation matching the verified role", async (role, path, implementation) => {
  db.rpc.mockReturnValue(queryResult({
    business: { ...businessWorkspace.business, slug: "ahaa" },
    profile: { ...workspaceProfile, role },
  }));
  const response = await proxy(new NextRequest(`https://app.test${path}`, { headers: { cookie: `aaha_business=${businessId}` } }));
  expect(response.headers.get("location")).toBeNull();
  expect(response.headers.get("x-middleware-rewrite")).toBe(`https://app.test${implementation}`);
  expect(response.headers.get("cache-control")).toContain("no-store");
});

it.each([
  ["ahaa", `ahaa_business=${businessId}`], ["ahaa", `aaha_business=${businessId}`],
  ["aaha", `ahaa_business=${businessId}`], ["aaha", `aaha_business=${businessId}`],
])("opens Aaha's pages whether the database holds %s and the browser sends %s", async (slug, cookie) => {
  db.rpc.mockReturnValue(queryResult({ ...adminWorkspace, business: { ...adminWorkspace.business, slug } }));
  const response = await proxy(new NextRequest("https://app.test/aaha/admin/invoices", { headers: { cookie } }));
  expect(response.headers.get("location")).toBeNull();
  expect(response.headers.get("x-middleware-rewrite")).toBe("https://app.test/admin/invoices");
});
it("moves old /ahaa links to /aaha, keeping the rest of the address", async () => {
  const response = await proxy(new NextRequest("https://app.test/ahaa/admin/invoices?x=1"));
  expect(response.status).toBe(307);
  expect(response.headers.get("location")).toBe("https://app.test/aaha/admin/invoices?x=1");
});

it.each([
  ["CENTRAL_ADMIN", "/aaha/admin", "/aaha/admin/dashboard"],
  ["BRANCH_MANAGER", "/aaha/branch", "/aaha/branch/home"],
  ["BRANCH_EMPLOYEE", "/aaha/branch", "/aaha/branch/inventory"],
  ["BRANCH_EMPLOYEE", "/aaha/admin/orders", "/aaha/branch/inventory"],
  ["BRANCH_EMPLOYEE", "/aaha/branch/invoices", "/aaha/branch/inventory"],
] as const)("redirects %s from %s to the in-business home if the path is a role entry or unauthorized", async (role, path, home) => {
  db.rpc.mockReturnValue(queryResult({
    business: { ...businessWorkspace.business, slug: "ahaa" },
    profile: { ...workspaceProfile, role },
  }));
  const response = await proxy(new NextRequest(`https://app.test${path}`, { headers: { cookie: `aaha_business=${businessId}` } }));
  expect(response.headers.get("location")).toBe(`https://app.test${home}`);
  expect(response.headers.get("x-middleware-rewrite")).toBeNull();
});

it.each([
  { ...businessWorkspace.business, slug: "another-business" },
  { ...businessWorkspace.business, id: otherBusinessId, slug: "ahaa" },
])("never renders a tenant page with an unrelated verified workspace", async business => {
  db.rpc.mockReturnValue(queryResult({ business, profile: adminWorkspace.profile }));
  const response = await proxy(new NextRequest("https://app.test/aaha/admin/invoices?tab=combined", { headers: { cookie: `aaha_business=${businessId}` } }));
  const target = new URL(response.headers.get("x-middleware-rewrite")!);
  expect(target.pathname).toBe("/aaha");
  expect(target.searchParams.get("next")).toBe("/aaha/admin/invoices?tab=combined");
});

it("serves old same-role bookmarks without redirecting an internal rewrite back to itself", async () => {
  db.rpc.mockReturnValue(queryResult({ ...adminWorkspace, business: { ...adminWorkspace.business, slug: "ahaa" } }));
  const response = await proxy(new NextRequest("https://app.test/admin/invoices?tab=combined", { headers: { cookie: `aaha_business=${businessId}` } }));
  expect(response.headers.get("x-middleware-next")).toBe("1");
  expect(response.headers.get("location")).toBeNull();
});
it("blocks a stale workspace on business APIs while preserving current and legacy requests", async () => {
  vi.stubEnv("NEXT_PUBLIC_BUSINESS_WORKSPACES_ENABLED", "true");
  const url = "https://app.test/api/receipts";
  const cookie = `aaha_business=${businessId}`;
  const stale = await proxy(new NextRequest(url, { headers: { cookie, "x-aaha-expected-business-id": otherBusinessId } }));
  expect(stale.status).toBe(409);
  expect(stale.headers.get("cache-control")).toContain("no-store");
  const current = await proxy(new NextRequest(url, { headers: { cookie, "x-aaha-expected-business-id": businessId } }));
  expect(current.headers.get("x-middleware-next")).toBe("1");
  expect((await proxy(new NextRequest(url, { headers: { cookie } }))).headers.get("x-middleware-next")).toBe("1");
  // A tab opened before the December 2026 rename sends the old cookie and header names.
  const oldCookie = `ahaa_business=${businessId}`;
  expect((await proxy(new NextRequest(url, { headers: { cookie: oldCookie, "x-ahaa-expected-business-id": businessId } }))).headers.get("x-middleware-next")).toBe("1");
  expect((await proxy(new NextRequest(url, { headers: { cookie: oldCookie, "x-ahaa-expected-business-id": otherBusinessId } }))).status).toBe(409);
});
it("keeps invitation acceptance on the business deployment and protects the page from caching and referrers", async () => {
  vi.stubEnv("APP_SURFACE", "business");
  db.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
  const response = await proxy(new NextRequest("https://app.test/accept-invite"));
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  expect(response.headers.get("location")).toBeNull();
  expect(db.auth.getUser).not.toHaveBeenCalled();
});
it("rejects invitation acceptance routes on the platform deployment", async () => {
  vi.stubEnv("APP_SURFACE", "platform");
  for (const path of ["/accept-invite", "/api/onboarding/accept"]) {
    expect((await proxy(new NextRequest(`https://app.test${path}`))).status).toBe(404);
  }
  expect(db.auth.getUser).not.toHaveBeenCalled();
});
