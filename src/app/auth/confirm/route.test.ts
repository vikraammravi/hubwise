import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { db, queryResult } from "@tests/mocks/supabase";
import { businessWorkspace } from "@tests/mocks/workspaces";
import { GET } from "./route";

const auth = db.auth as typeof db.auth & { verifyOtp: ReturnType<typeof vi.fn>; exchangeCodeForSession: ReturnType<typeof vi.fn> };
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServer: vi.fn(() => db) }));
const link = (cookie = "") => new NextRequest("https://app.test/auth/confirm?token_hash=abc&type=recovery", { headers: cookie ? { cookie } : {} });
const verified = () => auth.verifyOtp.mockResolvedValue({ data: { user: { id: businessWorkspace.profile.id } }, error: null });

beforeEach(() => {
  auth.verifyOtp = vi.fn();
  auth.exchangeCodeForSession = vi.fn();
  vi.stubEnv("NEXT_PUBLIC_BUSINESS_WORKSPACES_ENABLED", "true");
});

it("returns a verified reset to the business it was requested from, and clears that note", async () => {
  verified();
  db.rpc.mockReturnValue(queryResult(businessWorkspace));
  const response = await GET(link("hubwise_reset_business=other-business"));
  expect(response.headers.get("location")).toBe("https://app.test/other-business/set-password?flow=reset");
  expect(response.headers.get("set-cookie")).toMatch(/hubwise_reset_business=;.*Max-Age=0/i);
  expect(db.rpc).not.toHaveBeenCalled();
});

it("uses the account's own business when the reset was requested elsewhere, else the shared page", async () => {
  verified();
  db.rpc.mockReturnValue(queryResult(businessWorkspace));
  expect((await GET(link())).headers.get("location")).toBe("https://app.test/test-business/set-password?flow=reset");
  expect((await GET(link("hubwise_reset_business=..%2Fadmin"))).headers.get("location")).toBe("https://app.test/test-business/set-password?flow=reset");
  db.rpc.mockReturnValue(queryResult(null, { message: "Choose a workspace" }));
  expect((await GET(link())).headers.get("location")).toBe("https://app.test/set-password?flow=reset");
});

it("sends an expired link back to that business's recovery page, or the shared one", async () => {
  auth.verifyOtp.mockResolvedValue({ data: { user: null }, error: { message: "expired" } });
  expect((await GET(link("hubwise_reset_business=maple-kitchen"))).headers.get("location")).toBe("https://app.test/maple-kitchen/forgot-password?error=invalid_link");
  expect((await GET(link())).headers.get("location")).toBe("https://app.test/forgot-password?error=invalid_link");
});

it("keeps the console's own pages on the console", async () => {
  vi.stubEnv("APP_SURFACE", "platform");
  verified();
  const response = await GET(link("hubwise_reset_business=maple-kitchen"));
  expect(response.headers.get("location")).toBe("https://app.test/hubwise/set-password?flow=reset");
  expect(db.rpc).not.toHaveBeenCalled();
  auth.verifyOtp.mockResolvedValue({ data: { user: null }, error: { message: "expired" } });
  expect((await GET(link())).headers.get("location")).toBe("https://app.test/hubwise/forgot-password?error=invalid_link");
});

it("accepts only recovery links, never follows an outside address, and is never cached", async () => {
  vi.stubEnv("NEXT_PUBLIC_BUSINESS_WORKSPACES_ENABLED", "false");
  verified();
  const result = await GET(new NextRequest("https://app.test/auth/confirm?token_hash=hash&type=recovery&next=https://other.invalid"));
  expect(result.headers.get("location")).toBe("https://app.test/set-password?flow=reset");
  expect(auth.verifyOtp).toHaveBeenCalledWith({ token_hash: "hash", type: "recovery" });
  expect(result.headers.get("cache-control")).toBe("no-store");
  expect(result.headers.get("referrer-policy")).toBe("no-referrer");
  auth.exchangeCodeForSession.mockResolvedValue({ data: { user: null }, error: new Error("expired") });
  for (const query of ["", "?code=expired", "?token_hash=hash&type=signup"]) {
    expect((await GET(new NextRequest(`https://app.test/auth/confirm${query}`))).headers.get("location")).toBe("https://app.test/forgot-password?error=invalid_link");
  }
});
