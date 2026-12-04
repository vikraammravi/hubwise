import { beforeEach, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Login from "@/app/hubwise/page";
import ConsoleForgotPassword from "@/app/hubwise/forgot-password/page";
import ConsoleSetPassword from "@/app/hubwise/set-password/page";
import { db, queryResult, router } from "@tests/mocks/supabase";
import { PLATFORM_NAME } from "@/features/platform/brand";

// The console signs in at /hubwise, like a business at its own address.
vi.mock("next/navigation", async () => {
  const { router: mockRouter } = await import("@tests/mocks/supabase");
  return { useRouter: () => mockRouter, usePathname: () => "/hubwise", notFound: () => { throw new Error("NEXT_NOT_FOUND"); }, useSearchParams: () => new URLSearchParams() };
});
beforeEach(() => { vi.stubEnv("APP_SURFACE", "platform"); });

it("brands the superadmin sign-in as the platform, not Ahaa", () => {
  render(<Login />);
  expect(screen.getByRole("heading", { name: "Superadmin sign in" })).toBeInTheDocument();
  expect(screen.getAllByText(PLATFORM_NAME).length).toBeGreaterThanOrEqual(1);
  expect(screen.getByText("Platform admin")).toBeInTheDocument();
  expect(screen.getByText(new RegExp(`© \\d{4} ${PLATFORM_NAME}`))).toBeInTheDocument();
  expect(screen.queryByAltText(/Aaha/)).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Aaha Central")).not.toBeInTheDocument();
  expect(screen.queryByText(/Truly South/)).not.toBeInTheDocument();
  expect(screen.getByLabelText("Email")).toHaveAttribute("placeholder", "you@company.com");
  expect(screen.getByRole("link", { name: "Forgot password?" })).toHaveAttribute("href", "/hubwise/forgot-password");
});

it("enters the console only for a platform administrator", async () => {
  db.auth.signInWithPassword.mockResolvedValue({ data: { user: { id: "platform-user" } }, error: null });
  db.rpc.mockReturnValueOnce(queryResult(false));
  render(<Login />);
  await userEvent.type(screen.getByLabelText("Email"), "admin@example.invalid");
  await userEvent.type(screen.getByLabelText("Password"), "test-password-123");
  await userEvent.click(screen.getByRole("button", { name: "Sign In" }));
  expect(await screen.findByText("Platform access is required for this account.")).toBeInTheDocument();
  expect(router.replace).not.toHaveBeenCalled();
  db.rpc.mockReturnValueOnce(queryResult(true));
  await userEvent.click(screen.getByRole("button", { name: "Sign In" }));
  expect(db.rpc).toHaveBeenCalledWith("platform_is_administrator");
  expect(router.replace).toHaveBeenCalledWith("/superadmin");
});

it("links the console's recovery pages to each other and to /hubwise", async () => {
  const forgot = render(<ConsoleForgotPassword />);
  expect(screen.getByRole("link", { name: "Back to login" })).toHaveAttribute("href", "/hubwise");
  forgot.unmount();
  db.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
  render(<ConsoleSetPassword />);
  expect(await screen.findByRole("link", { name: "Request a new reset link" })).toHaveAttribute("href", "/hubwise/forgot-password");
});

it("serves the console's sign-in pages only on the console", () => {
  vi.stubEnv("APP_SURFACE", "business");
  for (const Page of [Login, ConsoleForgotPassword, ConsoleSetPassword]) expect(() => Page()).toThrow("NEXT_NOT_FOUND");
});
