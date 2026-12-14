import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CateringScreen } from "@/features/catering/components/CateringScreen";
import { savedDeliveryBooking } from "@tests/mocks/catering-screen";
import { cateringEvent } from "@tests/mocks/fixtures";

const mock = vi.hoisted(() => ({ fetch: vi.fn(), complete: vi.fn(), user: vi.fn(), due: vi.fn(), pay: vi.fn() }));
vi.mock("@/features/catering/data", () => ({
  fetchCatering: mock.fetch,
  completePastCatering: mock.complete,
  fetchCentralCateringLocation: vi.fn(),
  deleteCatering: vi.fn(),
  countPaymentDue: mock.due,
  recordCateringPayment: mock.pay,
}));
vi.mock("@/lib/useCurrentUser", () => ({ useCurrentUser: mock.user }));
vi.mock("@/features/catering/components/CateringEventDialog", () => ({
  CateringEventDialog: ({ onSaved }: { onSaved: (saved: typeof savedDeliveryBooking) => void }) =>
    <button onClick={() => onSaved(savedDeliveryBooking)}>Save test delivery</button>,
}));

beforeEach(() => {
  mock.user.mockReturnValue({ profile: { location_id: "test-branch", role: "BRANCH_MANAGER" }, loading: false, error: null });
  mock.complete.mockResolvedValue("test-branch");
  mock.fetch.mockResolvedValue({ rows: [], count: 0, page: 0 });
  mock.due.mockResolvedValue(0);
});
function chooseDates(start: string, end = start) {
  fireEvent.change(screen.getByLabelText("Start Date"), { target: { value: start } });
  fireEvent.change(screen.getByLabelText("End Date"), { target: { value: end } });
}
function expectDates(start: string, end = start) {
  expect(screen.getByLabelText("Start Date")).toHaveValue(start);
  expect(screen.getByLabelText("End Date")).toHaveValue(end);
}

it.each(["BRANCH_MANAGER", "BRANCH_EMPLOYEE"])("clears the automatically selected date when %s chooses All statuses", async role => {
  mock.user.mockReturnValue({ profile: { location_id: "test-branch", role }, loading: false, error: null });
  render(<CateringScreen />);
  await waitFor(() => expect(mock.fetch).toHaveBeenCalled());
  await userEvent.click(screen.getByRole("button", { name: "Save test delivery" }));
  expectDates("2030-06-15");
  await userEvent.selectOptions(screen.getByLabelText("Status"), "ALL");
  expectDates("");
  await waitFor(() => expect(mock.fetch).toHaveBeenLastCalledWith(expect.objectContaining({ status: "ALL", startDate: "", endDate: "", locationId: "test-branch" }), expect.any(AbortSignal)));
  expect(screen.queryByText(/Booking saved/)).not.toBeInTheDocument();
});

it("retains a date deliberately chosen by the user when selecting All statuses", async () => {
  render(<CateringScreen />);
  await waitFor(() => expect(mock.fetch).toHaveBeenCalled());
  await userEvent.click(screen.getByRole("button", { name: "Save test delivery" }));
  chooseDates("2029-05-03");
  await userEvent.selectOptions(screen.getByLabelText("Status"), "ALL");
  expectDates("2029-05-03");
  await waitFor(() => expect(mock.fetch).toHaveBeenLastCalledWith(expect.objectContaining({ status: "ALL", startDate: "2029-05-03", endDate: "2029-05-03" }), expect.any(AbortSignal)));
});

it.each(["PICKUP", "DELIVERY"])("applies the %s method without changing the chosen status or date", async method => {
  render(<CateringScreen />);
  await waitFor(() => expect(mock.fetch).toHaveBeenCalled());
  await userEvent.selectOptions(screen.getByLabelText("Status"), "ALL");
  chooseDates("2029-05-03");
  await userEvent.selectOptions(screen.getByLabelText("Pickup / Delivery"), method);
  expect(screen.getByLabelText("Status")).toHaveValue("ALL");
  expectDates("2029-05-03");
  await waitFor(() => expect(mock.fetch).toHaveBeenLastCalledWith(expect.objectContaining({ status: "ALL", fulfillment: method, startDate: "2029-05-03", page: 0 }), expect.any(AbortSignal)));
});

it("clears search, status, date, method and pagination to default", async () => {
  mock.fetch.mockImplementation(async ({ page }: {page:number}) => ({ rows: [], count: 100, page }));
  render(<CateringScreen />);
  await waitFor(() => expect(mock.fetch).toHaveBeenCalled());
  await userEvent.selectOptions(screen.getByLabelText("Status"), "ALL");
  await userEvent.selectOptions(screen.getByLabelText("Pickup / Delivery"), "DELIVERY");
  chooseDates("2029-05-03");
  await userEvent.type(screen.getByLabelText("Search customers"), "Nisha");
  await waitFor(() => expect(mock.fetch).toHaveBeenLastCalledWith(expect.objectContaining({ search: "Nisha" }), expect.any(AbortSignal)));
  await userEvent.click(screen.getByRole("button", { name: "Next" }));
  await waitFor(() => expect(mock.fetch).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 }), expect.any(AbortSignal)));
  await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(screen.getByLabelText("Search customers")).toHaveValue("");
  expect(screen.getByLabelText("Status")).toHaveValue("CONFIRMED");
  expect(screen.getByLabelText("Pickup / Delivery")).toHaveValue("ALL");
  expectDates("");
  await waitFor(() => expect(mock.fetch).toHaveBeenLastCalledWith(expect.objectContaining({ page: 0, search: "", status: "CONFIRMED", fulfillment: "ALL", startDate: "", endDate: "" }), expect.any(AbortSignal)));
});

it("shows every booking between the two dates, and accepts only one of them", async () => {
  render(<CateringScreen />);
  await waitFor(() => expect(mock.fetch).toHaveBeenCalled());
  expect(screen.queryByLabelText("Event Date")).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Start Date"), { target: { value: "2029-01-05" } });
  expect(screen.getByLabelText("Status")).toHaveValue("ALL");
  await waitFor(() => expect(mock.fetch).toHaveBeenLastCalledWith(expect.objectContaining({ status: "ALL", startDate: "2029-01-05", endDate: "" }), expect.any(AbortSignal)));
  fireEvent.change(screen.getByLabelText("End Date"), { target: { value: "2029-02-20" } });
  await waitFor(() => expect(mock.fetch).toHaveBeenLastCalledWith(expect.objectContaining({ startDate: "2029-01-05", endDate: "2029-02-20" }), expect.any(AbortSignal)));
  fireEvent.change(screen.getByLabelText("Start Date"), { target: { value: "" } });
  await waitFor(() => expect(mock.fetch).toHaveBeenLastCalledWith(expect.objectContaining({ startDate: "", endDate: "2029-02-20" }), expect.any(AbortSignal)));
});

it("says when the end date is before the start date", async () => {
  render(<CateringScreen />);
  await waitFor(() => expect(mock.fetch).toHaveBeenCalled());
  chooseDates("2029-05-03", "2029-05-01");
  expect(screen.getByLabelText("End Date")).toBeInvalid();
  expect(screen.getByLabelText("End Date")).toHaveAccessibleDescription("End Date is before Start Date.");
  chooseDates("2029-05-03");
  expect(screen.queryByText("End Date is before Start Date.")).not.toBeInTheDocument();
});

it.each(["0202-05-03", "20266-05-03"])("does not filter by the incomplete or impossible year in %s", async date => {
  render(<CateringScreen />);
  await waitFor(() => expect(mock.fetch).toHaveBeenCalled());
  fireEvent.change(screen.getByLabelText("Start Date"), { target: { value: date } });
  expect(screen.getByLabelText("Start Date")).toHaveAccessibleDescription("Enter the full year, such as 2026.");
  await waitFor(() => expect(mock.fetch).toHaveBeenLastCalledWith(expect.objectContaining({ status: "ALL", startDate: "" }), expect.any(AbortSignal)));
});

it("keeps a Confirmed status the user picked when the only date is retyped", async () => {
  render(<CateringScreen />);
  await waitFor(() => expect(mock.fetch).toHaveBeenCalled());
  const start = screen.getByLabelText("Start Date");
  fireEvent.change(start, { target: { value: "2029-05-03" } });
  await userEvent.selectOptions(screen.getByLabelText("Status"), "CONFIRMED");
  fireEvent.change(start, { target: { value: "" } });
  fireEvent.change(start, { target: { value: "2029-05-04" } });
  expect(screen.getByLabelText("Status")).toHaveValue("CONFIRMED");
});

it("points to past events that still owe money and records a payment", async () => {
  const event = { ...cateringEvent, event_datetime: "2026-10-01T18:00:00Z" };
  mock.due.mockResolvedValue(1);
  mock.fetch.mockImplementation(async ({ status }: { status: string }) => ({ rows: status === "PAYMENT_DUE" ? [event] : [], count: 1, page: 0 }));
  mock.pay.mockResolvedValue(undefined);
  render(<CateringScreen />);
  expect(await screen.findByText(/1 past event still has a payment due/)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Show Payment Due" }));
  expect(screen.getByLabelText("Status")).toHaveValue("PAYMENT_DUE");
  await userEvent.click(await screen.findByRole("button", { name: `Record payment from ${event.customer_name}` }));
  const dialog = within(screen.getByRole("dialog"));
  const amount = dialog.getByLabelText(/Amount Received/);
  expect(amount).toHaveValue(80);
  await userEvent.clear(amount); await userEvent.type(amount, "30");
  await userEvent.click(dialog.getByRole("button", { name: "Save Payment" }));
  expect(mock.pay).toHaveBeenCalledWith(event, 30);
  expect(await screen.findByText(/\$50\.00 is still due/)).toBeVisible();
});
