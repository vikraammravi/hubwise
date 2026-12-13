import { expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ProfileEditDialog } from "@/features/users/components/ProfileEditDialog";
import { branch, profile } from "@tests/mocks/fixtures";
import { db, queryResult } from "@tests/mocks/supabase";

it("profile editing updates assigned role without creating another login",async()=>{
  const query=queryResult(null);db.from.mockReturnValue(query);render(<ProfileEditDialog profile={profile} locations={[branch]} open onOpenChange={vi.fn()} onSaved={vi.fn()}/>);await userEvent.selectOptions(screen.getByLabelText("Role"),"BRANCH_EMPLOYEE");await userEvent.click(screen.getByRole("button",{name:"Save Changes"}));expect(query.update).toHaveBeenCalledWith(expect.objectContaining({role:"BRANCH_EMPLOYEE",location_id:branch.id}));expect(fetch).not.toHaveBeenCalled();
});

it("sends the email only when the admin changed it",async()=>{
  vi.stubEnv("NEXT_PUBLIC_BUSINESS_WORKSPACES_ENABLED","true");
  vi.mocked(fetch).mockImplementation(async()=>Response.json({ok:true}));
  render(<ProfileEditDialog profile={profile} locations={[branch]} open canEditEmail onOpenChange={vi.fn()} onSaved={vi.fn()}/>);
  const sent=()=>JSON.parse(vi.mocked(fetch).mock.lastCall![1]!.body as string);
  await userEvent.click(screen.getByRole("button",{name:"Save Changes"}));
  expect(sent()).not.toHaveProperty("email");
  const email=screen.getByLabelText(/Email/);await userEvent.clear(email);await userEvent.type(email,"New.Branch@example.com");
  await userEvent.click(screen.getByRole("button",{name:"Save Changes"}));
  expect(sent()).toMatchObject({email:"new.branch@example.com"});
});

it("has no email field when the admin may not change it",()=>{
  render(<ProfileEditDialog profile={profile} locations={[branch]} open onOpenChange={vi.fn()} onSaved={vi.fn()}/>);
  expect(screen.queryByLabelText(/Email/)).not.toBeInTheDocument();
});
