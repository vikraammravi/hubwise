import { afterEach, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import SetPassword from "@/app/set-password/page";
import BusinessSetPassword from "@/app/[slug]/set-password/page";
import { db, queryResult, router } from "@tests/mocks/supabase";
import { loginBrandingRow } from "@tests/mocks/platform-branding";
vi.mock("@/lib/supabase/server", () => ({ createSupabaseServer: vi.fn(() => db) }));
import userEvent from "@testing-library/user-event";
import { profile } from "@tests/mocks/fixtures";

const search = vi.hoisted(() => ({ value: "" }));
vi.mock("next/navigation", async () => {
  const { router: mockRouter } = await import("@tests/mocks/supabase");
  return { useRouter: () => mockRouter, usePathname: () => "/set-password", useSearchParams: () => new URLSearchParams(search.value) };
});
afterEach(() => { search.value = ""; });

it("expired reset sessions disable password submission",async()=>{
  render(<SetPassword/>);expect(await screen.findByText(/link is invalid or expired/)).toBeVisible();expect(screen.getByRole("button",{name:"Continue"})).toBeDisabled();expect(db.auth.updateUser).not.toHaveBeenCalled();
});

it("authenticated password update saves and signs out",async()=>{
  db.auth.getUser.mockResolvedValue({data:{user:{id:profile.id}},error:null});render(<SetPassword/>);await waitFor(()=>expect(screen.getByLabelText("New Password")).toBeEnabled());await userEvent.type(screen.getByLabelText("New Password"),"new-password-123");await userEvent.type(screen.getByLabelText("Confirm Password"),"new-password-123");await userEvent.click(screen.getByRole("button",{name:"Continue"}));expect(db.auth.updateUser).toHaveBeenCalledWith({password:"new-password-123"});expect(db.auth.signOut).toHaveBeenCalledWith({scope:"global"});
});

it("a business's own page returns to that business's sign-in with the reset notice",async()=>{
  vi.stubEnv("NEXT_PUBLIC_BUSINESS_WORKSPACES_ENABLED","true");search.value="flow=reset";
  db.auth.getUser.mockResolvedValue({data:{user:{id:profile.id}},error:null});
  db.auth.updateUser.mockResolvedValue({error:null});db.auth.signOut.mockResolvedValue({error:null});
  db.rpc.mockReturnValue(queryResult(loginBrandingRow));
  render(await BusinessSetPassword({params:Promise.resolve({slug:"maple-kitchen"}),searchParams:Promise.resolve({flow:"reset"})}));
  await waitFor(()=>expect(screen.getByLabelText("New Password")).toBeEnabled());
  await userEvent.type(screen.getByLabelText("New Password"),"new-password-123");await userEvent.type(screen.getByLabelText("Confirm Password"),"new-password-123");
  await userEvent.click(screen.getByRole("button",{name:"Reset Password"}));
  await waitFor(()=>expect(router.replace).toHaveBeenCalledWith("/maple-kitchen?reset=1"));
});

it("an expired link on a business's page asks for a new one from that business",async()=>{
  vi.stubEnv("NEXT_PUBLIC_BUSINESS_WORKSPACES_ENABLED","true");
  db.rpc.mockReturnValue(queryResult(loginBrandingRow));
  render(await BusinessSetPassword({params:Promise.resolve({slug:"maple-kitchen"}),searchParams:Promise.resolve({})}));
  expect(await screen.findByRole("link",{name:"Request a new reset link"})).toHaveAttribute("href","/maple-kitchen/forgot-password");
  expect(screen.getByRole("img",{name:"Spice Route Kitchens logo"})).toBeInTheDocument();
});

it("the shared page on the business app confirms in place, since there is no shared business sign-in",async()=>{
  search.value="flow=reset";
  db.auth.getUser.mockResolvedValue({data:{user:{id:profile.id}},error:null});
  db.auth.updateUser.mockResolvedValue({error:null});db.auth.signOut.mockResolvedValue({error:null});
  render(<SetPassword/>);
  await waitFor(()=>expect(screen.getByLabelText("New Password")).toBeEnabled());
  await userEvent.type(screen.getByLabelText("New Password"),"new-password-123");await userEvent.type(screen.getByLabelText("Confirm Password"),"new-password-123");
  await userEvent.click(screen.getByRole("button",{name:"Reset Password"}));
  expect(await screen.findByText(/Your password is updated/)).toBeVisible();
  expect(router.replace).not.toHaveBeenCalled();
});

it("a Hubwise reset link saves through Hubwise, hides the link's secret and returns to the business's sign-in",async()=>{
  vi.stubEnv("NEXT_PUBLIC_BUSINESS_WORKSPACES_ENABLED","true");search.value="flow=reset";
  const token="A".repeat(43);
  window.history.replaceState(null,"",`/aaha/set-password?flow=reset#token=${token}`);
  db.rpc.mockReturnValue(queryResult(loginBrandingRow));
  vi.mocked(fetch).mockResolvedValue(Response.json({signInPath:"/aaha"}));
  render(await BusinessSetPassword({params:Promise.resolve({slug:"aaha"}),searchParams:Promise.resolve({flow:"reset"})}));
  await waitFor(()=>expect(screen.getByLabelText("New Password")).toBeEnabled());
  expect(window.location.hash).toBe("");
  expect(db.auth.getUser).not.toHaveBeenCalled();
  await userEvent.type(screen.getByLabelText("New Password"),"new-password-123");await userEvent.type(screen.getByLabelText("Confirm Password"),"new-password-123");
  await userEvent.click(screen.getByRole("button",{name:"Reset Password"}));
  expect(fetch).toHaveBeenCalledWith("/api/password-reset/complete",expect.objectContaining({method:"POST",body:JSON.stringify({token,password:"new-password-123",business:"aaha"})}));
  await waitFor(()=>expect(router.replace).toHaveBeenCalledWith("/aaha?reset=1"));
  expect(db.auth.updateUser).not.toHaveBeenCalled();
});

it("an expired Hubwise reset link offers a new one",async()=>{
  window.history.replaceState(null,"",`/set-password#token=${"B".repeat(43)}`);
  vi.mocked(fetch).mockResolvedValue(Response.json({error:"This reset link is invalid or expired. Request a new one.",code:"invalid_link"},{status:400}));
  render(<SetPassword/>);
  await waitFor(()=>expect(screen.getByLabelText("New Password")).toBeEnabled());
  await userEvent.type(screen.getByLabelText("New Password"),"new-password-123");await userEvent.type(screen.getByLabelText("Confirm Password"),"new-password-123");
  await userEvent.click(screen.getByRole("button",{name:"Continue"}));
  expect(await screen.findByText("This reset link is invalid or expired. Request a new one.")).toBeVisible();
  expect(screen.getByRole("link",{name:"Request a new reset link"})).toHaveAttribute("href","/forgot-password");
});

it("keeps the link when the server refuses the password for another reason",async()=>{
  window.history.replaceState(null,"",`/set-password#token=${"C".repeat(43)}`);
  vi.mocked(fetch).mockResolvedValue(Response.json({error:"Password must be 12–128 characters."},{status:400}));
  render(<SetPassword/>);
  await waitFor(()=>expect(screen.getByLabelText("New Password")).toBeEnabled());
  await userEvent.type(screen.getByLabelText("New Password"),"new-password-123");await userEvent.type(screen.getByLabelText("Confirm Password"),"new-password-123");
  await userEvent.click(screen.getByRole("button",{name:"Continue"}));
  expect(await screen.findByText("Password must be 12–128 characters.")).toBeVisible();
  expect(screen.getByLabelText("New Password")).toBeEnabled();
});

it("says so when other devices could not be signed out",async()=>{
  window.history.replaceState(null,"",`/set-password#token=${"D".repeat(43)}`);
  vi.mocked(fetch).mockResolvedValue(Response.json({signInPath:"/aaha",signedOutElsewhere:false}));
  render(<SetPassword/>);
  await waitFor(()=>expect(screen.getByLabelText("New Password")).toBeEnabled());
  await userEvent.type(screen.getByLabelText("New Password"),"new-password-123");await userEvent.type(screen.getByLabelText("Confirm Password"),"new-password-123");
  await userEvent.click(screen.getByRole("button",{name:"Continue"}));
  expect(await screen.findByText(/other devices could not be signed out/)).toBeVisible();
  expect(screen.getByRole("link",{name:"Continue to sign in"})).toHaveAttribute("href","/aaha");
});
