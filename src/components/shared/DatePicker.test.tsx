import { useState } from "react";
import { expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { DatePicker } from "./DatePicker";
import { chooseDate, clickDay } from "@tests/mocks/calendar";

const changed = vi.fn();
function Picker({ initial = "", ...props }: { initial?: string } & Partial<Parameters<typeof DatePicker>[0]>) {
  const [value, setValue] = useState(initial);
  return <DatePicker id="day" label="Day" value={value} onChange={next => { changed(next); setValue(next); }} {...props} />;
}

it("shows the chosen date the way the lists do, closes, and returns to the box", async () => {
  render(<Picker />);
  expect(screen.getByLabelText("Day")).toHaveTextContent("Choose a date");
  chooseDate("Day", "2026-11-01");
  expect(changed).toHaveBeenCalledExactlyOnceWith("2026-11-01");
  expect(screen.queryByRole("grid")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Day")).toHaveTextContent("Nov 1, 2026");
  await waitFor(() => expect(screen.getByLabelText("Day")).toHaveFocus());
});

it("does not allow a day after the last one", async () => {
  render(<Picker initial="2026-11-10" max="2026-11-10" />);
  await userEvent.click(screen.getByLabelText("Day"));
  expect(screen.getByRole("button", { name: "Wednesday, November 11, 2026" })).toHaveAttribute("aria-disabled", "true");
  clickDay("2026-11-11");
  expect(changed).not.toHaveBeenCalled();
});

it("moves a year at a time, for a misread year", async () => {
  render(<Picker initial="2019-11-26" />);
  await userEvent.click(screen.getByLabelText("Day"));
  await userEvent.click(screen.getByRole("button", { name: "Next year" }));
  expect(screen.getByRole("grid", { name: "November 2020" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Previous year" }));
  expect(screen.getByRole("grid", { name: "November 2019" })).toBeVisible();
});

it("offers to clear only a date that may be empty", async () => {
  const { unmount } = render(<Picker initial="2026-11-10" />);
  await userEvent.click(screen.getByLabelText("Day"));
  expect(screen.queryByRole("button", { name: "Clear date" })).not.toBeInTheDocument();
  unmount();
  render(<Picker initial="2026-11-10" clearable />);
  await userEvent.click(screen.getByLabelText("Day"));
  await userEvent.click(screen.getByRole("button", { name: "Clear date" }));
  expect(changed).toHaveBeenLastCalledWith("");
  expect(screen.getByLabelText("Day")).toHaveTextContent("Any date");
});

it("closes on its own inside a dialog, and is disabled with the form around it", async () => {
  render(<Dialog open><DialogContent aria-describedby={undefined}><DialogTitle>Form</DialogTitle><Picker /><fieldset disabled><DatePicker id="off" label="Off" value="2026-11-10" onChange={changed} /></fieldset></DialogContent></Dialog>);
  expect(screen.getByLabelText("Off")).toBeDisabled();
  await userEvent.click(screen.getByLabelText("Day"));
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("grid")).not.toBeInTheDocument();
  expect(screen.getByRole("dialog", { name: "Form" })).toBeVisible();
});
