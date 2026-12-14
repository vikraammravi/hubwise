import { beforeEach, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FilterBar } from "@/components/shared/FilterBar";

beforeEach(()=>{vi.mocked(window.matchMedia).mockReturnValue({matches:true,addEventListener:vi.fn(),removeEventListener:vi.fn()} as unknown as MediaQueryList);});

it("opens the filters without focusing a field, so the phone keyboard stays closed until one is tapped",async()=>{
  const user=userEvent.setup();
  render(<FilterBar><label>Search<input type="search"/></label></FilterBar>);
  await user.click(screen.getByRole("button",{name:"Search & filters"}));
  const sheet=screen.getByRole("dialog",{name:"Search & filters"}),field=screen.getByLabelText("Search");
  expect(sheet).toHaveFocus();
  await user.click(field);
  expect(field).toHaveFocus();
});
