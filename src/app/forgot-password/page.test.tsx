import { afterEach, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ForgotPassword from "@/app/forgot-password/page";
import BusinessForgotPassword from "@/app/[slug]/forgot-password/page";
import { db, queryResult } from "@tests/mocks/supabase";
import { loginBrandingRow } from "@tests/mocks/platform-branding";
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServer: vi.fn(() => db) }));

const search = vi.hoisted(() => ({ value: "" }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(search.value),
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
  redirect: (path: string) => { throw new Error("NEXT_REDIRECT:" + path); },
}));
afterEach(() => { search.value = ""; });

it("forgot password requests the configured callback instead of pretending to send",async()=>{
  render(<ForgotPassword/>);await userEvent.type(screen.getByLabelText("Email"),"manager@example.invalid");await userEvent.click(screen.getByRole("button",{name:"Send Reset Link"}));expect(await screen.findByText("Check your inbox")).toBeVisible();expect(db.auth.resetPasswordForEmail).toHaveBeenCalledWith("manager@example.invalid",{redirectTo:`${window.location.origin}/auth/confirm`});
});

it("email delivery errors do not show success",async()=>{
  db.auth.resetPasswordForEmail.mockResolvedValue({error:new Error("Email rate limit reached")});render(<ForgotPassword/>);await userEvent.type(screen.getByLabelText("Email"),"manager@example.invalid");await userEvent.click(screen.getByRole("button",{name:"Send Reset Link"}));expect(await screen.findByText("Email rate limit reached")).toBeVisible();expect(screen.queryByText("Check your inbox")).not.toBeInTheDocument();
});

it("the shared business page has no shared sign-in to return to", () => {
  render(<ForgotPassword />);
  expect(screen.queryByRole("link", { name: "Back to login" })).not.toBeInTheDocument();
  expect(screen.getByText("Sign in at your business's address.")).toBeInTheDocument();
});

it("a business's own page returns to its sign-in and remembers the business for the reset link", async () => {
  vi.stubEnv("NEXT_PUBLIC_BUSINESS_WORKSPACES_ENABLED", "true");
  db.rpc.mockReturnValue(queryResult(loginBrandingRow));
  vi.mocked(fetch).mockResolvedValue(Response.json({ fallback: true }));
  const { container } = render(await BusinessForgotPassword({ params: Promise.resolve({ slug: "maple-kitchen" }) }));
  expect(db.rpc).toHaveBeenCalledWith("business_login_branding", { p_slug: "maple-kitchen" });
  // The business's own look, as on its sign-in page: logo and accent colour.
  expect(screen.getByRole("img", { name: "Spice Route Kitchens logo" })).toHaveAttribute("src", loginBrandingRow.logo_url);
  expect((container.querySelector(".neutral-surface") as HTMLElement).style.getPropertyValue("--primary")).toBe("#0ea5e9");
  expect(screen.getByRole("link", { name: "Back to login" })).toHaveAttribute("href", "/maple-kitchen");
  await userEvent.type(screen.getByLabelText("Email"), "manager@example.invalid");
  await userEvent.click(screen.getByRole("button", { name: "Send Reset Link" }));
  expect(await screen.findByText("Check your inbox")).toBeVisible();
  // While Hubwise email is not set up, the sign-in service's reset email is used.
  expect(fetch).toHaveBeenCalledWith("/api/password-reset", expect.objectContaining({ method: "POST", body: JSON.stringify({ email: "manager@example.invalid", business: "maple-kitchen" }) }));
  expect(db.auth.resetPasswordForEmail).toHaveBeenCalledWith("manager@example.invalid", { redirectTo: `${window.location.origin}/auth/confirm` });
});

it("a business's own page uses Hubwise's reset email when it is set up", async () => {
  vi.stubEnv("NEXT_PUBLIC_BUSINESS_WORKSPACES_ENABLED", "true");
  db.rpc.mockReturnValue(queryResult(loginBrandingRow));
  vi.mocked(fetch).mockResolvedValue(Response.json({ sent: true }));
  render(await BusinessForgotPassword({ params: Promise.resolve({ slug: "maple-kitchen" }) }));
  await userEvent.type(screen.getByLabelText("Email"), "manager@example.invalid");
  await userEvent.click(screen.getByRole("button", { name: "Send Reset Link" }));
  expect(await screen.findByText("Check your inbox")).toBeVisible();
  expect(db.auth.resetPasswordForEmail).not.toHaveBeenCalled();
});

it.each([
  ["the console", { APP_SURFACE: "platform", NEXT_PUBLIC_BUSINESS_WORKSPACES_ENABLED: "true" }, "maple-kitchen", "NEXT_NOT_FOUND"],
  ["a reserved address", { NEXT_PUBLIC_BUSINESS_WORKSPACES_ENABLED: "true" }, "admin", "NEXT_NOT_FOUND"],
  ["the old Ahaa spelling", { NEXT_PUBLIC_BUSINESS_WORKSPACES_ENABLED: "true" }, "ahaa", "NEXT_REDIRECT:/aaha/forgot-password"],
  ["an unknown business", { NEXT_PUBLIC_BUSINESS_WORKSPACES_ENABLED: "true" }, "no-such-business", "NEXT_NOT_FOUND"],
])("a business page is not served on %s", async (_, env, slug, outcome) => {
  db.rpc.mockReturnValue(queryResult(null));
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  await expect(BusinessForgotPassword({ params: Promise.resolve({ slug }) })).rejects.toThrow(outcome);
});
