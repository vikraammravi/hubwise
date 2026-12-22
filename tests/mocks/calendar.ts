import { fireEvent, screen, within } from "@testing-library/react";

const day = (date: string) => new Date(`${date}T00:00:00Z`);
/** Turns the open calendar to the date's month and clicks the day, as a user would. */
export function clickDay(date: string) {
  const calendar = within(screen.getByRole("dialog", { name: /Choose (Start|End|From|To) Date/ }));
  for (let turns = 0; turns < 400; turns++) {
    const shown = new Date(`${calendar.getByRole("grid").getAttribute("aria-label")} 1 UTC`).toISOString().slice(0, 7);
    if (shown === date.slice(0, 7)) break;
    fireEvent.click(calendar.getByRole("button", { name: shown < date ? "Next month" : "Previous month" }));
  }
  fireEvent.click(calendar.getByRole("button", { name: day(date).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric" }) }));
}
/** Opens Start Date (or the first date's own label) and picks the first and last day. */
export function chooseDates(start: string, end = start, label = "Start Date") {
  fireEvent.click(screen.getByLabelText(label));
  clickDay(start);
  clickDay(end);
}
