import { fireEvent, screen, within } from "@testing-library/react";

const day = (date: string) => new Date(`${date}T00:00:00Z`);
/** Turns the open calendar to the date's month and clicks the day, as a user would. */
export function clickDay(date: string) {
  const calendar = within(screen.getByRole("dialog", { name: /^Choose / }));
  for (let turns = 0; turns < 400; turns++) {
    const shown = new Date(`${calendar.getByRole("grid").getAttribute("aria-label")} 1 UTC`).toISOString().slice(0, 7);
    if (shown === date.slice(0, 7)) break;
    const months = (Number(date.slice(0, 4)) - Number(shown.slice(0, 4))) * 12 + Number(date.slice(5, 7)) - Number(shown.slice(5, 7));
    fireEvent.click(calendar.getByRole("button", { name: `${months > 0 ? "Next" : "Previous"} ${Math.abs(months) >= 12 ? "year" : "month"}` }));
  }
  fireEvent.click(calendar.getByRole("button", { name: day(date).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", year: "numeric" }) }));
}
/** Opens Start Date (or the first date's own label) and picks the first and last day. */
export function chooseDates(start: string, end = start, label = "Start Date") {
  fireEvent.click(screen.getByLabelText(label));
  clickDay(start);
  clickDay(end);
}
/** Opens a single date box and picks a day. */
export function chooseDate(label: string | RegExp, date: string) {
  fireEvent.click(screen.getByLabelText(label));
  clickDay(date);
}
