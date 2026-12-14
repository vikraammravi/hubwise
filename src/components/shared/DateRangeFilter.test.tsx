import { useState } from "react";
import { expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FilterBar } from "./FilterBar";
import { ALL_DATES, DateRangeFilter, type DateRange } from "./DateRangeFilter";
import { chooseDates, clickDay } from "@tests/mocks/calendar";
import { mockViewport } from "@tests/mocks/viewport";

const changed = vi.fn();
function Filter({ initial = ALL_DATES }: { initial?: DateRange }) {
  const [value, setValue] = useState(initial);
  return <DateRangeFilter id="dates" value={value} onChange={next => { changed(next); setValue(next); }} />;
}

it("picks the first and last day in one calendar, highlights the days between and closes", async () => {
  render(<Filter />);
  expect(screen.getByLabelText("Start Date")).toHaveTextContent("Any date");
  chooseDates("2029-05-03", "2029-05-05");
  expect(changed).toHaveBeenNthCalledWith(1, { start: "2029-05-03", end: "" });
  expect(changed).toHaveBeenLastCalledWith({ start: "2029-05-03", end: "2029-05-05" });
  expect(screen.queryByRole("grid")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Start Date")).toHaveTextContent("May 3, 2029");
  expect(screen.getByLabelText("End Date")).toHaveTextContent("May 5, 2029");
  await userEvent.click(screen.getByLabelText("End Date"));
  expect(screen.getAllByRole("gridcell", { selected: true }).map(cell => cell.textContent)).toEqual(["3", "4", "5"]);
});

it("accepts only an end date", async () => {
  render(<Filter />);
  await userEvent.click(screen.getByLabelText("End Date"));
  clickDay("2029-05-05");
  expect(changed).toHaveBeenCalledExactlyOnceWith({ start: "", end: "2029-05-05" });
  expect(screen.queryByRole("grid")).not.toBeInTheDocument();
});

it("does not let the end date come before the start date", async () => {
  render(<Filter initial={{ start: "2029-05-03", end: "2029-05-05" }} />);
  await userEvent.click(screen.getByLabelText("End Date"));
  expect(screen.getByRole("button", { name: "Wednesday, May 2, 2029" })).toHaveAttribute("aria-disabled", "true");
  clickDay("2029-05-02");
  expect(changed).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Done" }));
  // A later start date leaves no valid end date, so it is asked for again.
  await userEvent.click(screen.getByLabelText("Start Date"));
  clickDay("2029-05-20");
  expect(changed).toHaveBeenLastCalledWith({ start: "2029-05-20", end: "" });
  expect(screen.getByText("Choose the last day")).toBeVisible();
});

it("clears both dates", async () => {
  render(<Filter initial={{ start: "2029-05-03", end: "2029-05-05" }} />);
  await userEvent.click(screen.getByLabelText("End Date"));
  await userEvent.click(screen.getByRole("button", { name: "Clear dates" }));
  expect(changed).toHaveBeenLastCalledWith(ALL_DATES);
});

it("works from the keyboard and returns to the field", async () => {
  render(<Filter initial={{ start: "2029-05-31", end: "2029-05-31" }} />);
  screen.getByLabelText("Start Date").focus();
  await userEvent.keyboard("{Enter}");
  expect(screen.getByRole("button", { name: "Thursday, May 31, 2029" })).toHaveFocus();
  await userEvent.keyboard("{ArrowRight}");
  expect(screen.getByRole("button", { name: "Friday, June 1, 2029" })).toHaveFocus();
  await userEvent.keyboard("{Enter}{ArrowDown}{Enter}");
  expect(changed).toHaveBeenLastCalledWith({ start: "2029-06-01", end: "2029-06-08" });
  expect(screen.getByLabelText("Start Date")).toHaveFocus();
});

it("moves to the start and end of the week, and keeps focus after clearing", async () => {
  render(<Filter initial={{ start: "2029-05-03", end: "2029-05-03" }} />);
  await userEvent.click(screen.getByLabelText("Start Date"));
  await userEvent.keyboard("{Home}");
  expect(screen.getByRole("button", { name: "Sunday, April 29, 2029" })).toHaveFocus();
  await userEvent.keyboard("{End}");
  expect(screen.getByRole("button", { name: "Saturday, May 5, 2029" })).toHaveFocus();
  await userEvent.click(screen.getByRole("button", { name: "Clear dates" }));
  expect(screen.getByRole("button", { name: "Saturday, May 5, 2029" })).toHaveFocus();
});

it("closes only the calendar, not the phone filter sheet", async () => {
  mockViewport(375);
  render(<FilterBar><Filter /></FilterBar>);
  await userEvent.click(screen.getByRole("button", { name: "Search & filters" }));
  await userEvent.click(screen.getByLabelText("Start Date"));
  expect(screen.getByRole("grid")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("grid")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Show results" })).toBeVisible();
  expect(screen.getByLabelText("Start Date")).toHaveFocus();
});
