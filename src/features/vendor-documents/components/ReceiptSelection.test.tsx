import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ReceiptsPage from "./ReceiptsPage";
import { chooseDates } from "@tests/mocks/calendar";
import { purchaseReceipt } from "@tests/mocks/receipts";
import type { PurchaseReceipt } from "../domain";

const invoice = (id: string, vendor: string, total: number, extra: Partial<PurchaseReceipt> = {}, currency = "CAD"): PurchaseReceipt => ({ ...purchaseReceipt, status: "SAVED", id, ...extra, details: { ...purchaseReceipt.details, vendor, invoiceNumber: id, total, currency } });
const pages = [
  [invoice("D-1", "Pitama", 999, { status: "DRAFT" }), invoice("P-1", "PITAMA FOODS", 100), invoice("P-2", "Pitama Foods Inc", 50), invoice("U-1", "Pitama", 7, {}, "USD")],
  [invoice("P-3", "Pitama", 25)],
];
const calls = (part: string) => vi.mocked(fetch).mock.calls.map(([url]) => String(url)).filter(url => url.includes(part));
beforeEach(() => {
  vi.mocked(fetch).mockImplementation(async input => {
    const url = new URL(String(input), "https://app.test");
    if (url.pathname.endsWith("/matching")) return Response.json({ rows: pages.flat().filter(row => row.status === "SAVED") });
    return Response.json({ rows: pages[Number(url.searchParams.get("page"))], count: 30 });
  });
});
const tick = (id: string) => screen.findByRole("checkbox", { name: new RegExp(`^Select .*invoice ${id}( |$)`) });
async function search(text = "pitama") {
  render(<ReceiptsPage />);
  await screen.findByText("P-1");
  await userEvent.type(screen.getByLabelText("Search invoices"), text);
  await tick("P-1");
  await waitFor(() => expect(screen.getByRole("checkbox", { name: /invoice P-1$/ })).toBeEnabled());
}
const total = (dialog: HTMLElement) => within(dialog).getByText(/^Combined total/);

it("offers tick boxes and Preview only while searching", async () => {
  render(<ReceiptsPage />);
  await screen.findByText("P-1");
  expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Preview" })).not.toBeInTheDocument();
  expect(screen.getByText(/To combine invoices, search for a vendor/)).toBeVisible();
  await userEvent.type(screen.getByLabelText("Search invoices"), "pitama");
  await tick("P-1");
  expect(screen.getByRole("button", { name: "Preview" })).toBeDisabled();
  // Above the filters, not under the list.
  expect(screen.getByRole("group", { name: "Selected invoices" }).compareDocumentPosition(screen.getByLabelText("Search invoices")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await userEvent.clear(screen.getByLabelText("Search invoices"));
  await waitFor(() => expect(screen.queryByRole("checkbox")).not.toBeInTheDocument());
});

it("combines ticked invoices from several pages, and lets one be left out of the preview", async () => {
  await search();
  expect(await tick("D-1")).toBeDisabled();
  expect(await tick("D-1")).toHaveAccessibleName(/draft: complete it first/);
  await userEvent.click(await tick("P-1"));
  // US dollars cannot be added to Canadian dollars.
  expect(await tick("U-1")).toBeDisabled();
  expect(await tick("U-1")).toHaveAccessibleName(/USD: a different currency/);
  await userEvent.click(screen.getByRole("button", { name: "Next" }));
  await waitFor(async () => expect(await tick("P-3")).toBeEnabled());
  await userEvent.click(await tick("P-3"));
  expect(screen.getByRole("group", { name: "Selected invoices" })).toHaveTextContent("2 selected · CA$125.00");
  await userEvent.click(screen.getByRole("button", { name: "Preview" }));
  const dialog = screen.getByRole("dialog");
  expect(total(dialog)).toHaveTextContent("125.00");
  expect(dialog).toHaveTextContent("Vendor names included: PITAMA FOODS, Pitama");
  // Rice: 2 on each invoice.
  expect(within(dialog).getByText("Rice").closest("tr")).toHaveTextContent("4");
  await userEvent.click(within(dialog).getByRole("checkbox", { name: "Include invoice P-1" }));
  expect(total(dialog)).toHaveTextContent("25.00");
  expect(within(dialog).getByText("Invoices (1 of 2)")).toBeVisible();
  await userEvent.click(within(dialog).getByRole("checkbox", { name: "Include invoice P-3" }));
  expect(within(dialog).getByText(/Tick at least one invoice/)).toBeVisible();
});

it("selects every matching completed invoice in one currency, and says what it left out", async () => {
  await search();
  await userEvent.click(screen.getByRole("button", { name: "Select All" }));
  const bar = screen.getByRole("group", { name: "Selected invoices" });
  await waitFor(() => expect(bar).toHaveTextContent("3 selected · CA$175.00"));
  expect(bar).toHaveTextContent("1 in USD not selected");
  expect(calls("/matching")[0]).toContain("search=pitama");
  await userEvent.click(screen.getByRole("button", { name: "Clear" }));
  expect(bar).toHaveTextContent("Tick invoices to preview them together");
  expect(await tick("P-1")).not.toBeChecked();
});

it("shows what was bought at each price, separates very different prices, and points out wrong lines", async () => {
  const items = (description: string, quantity: number, unitPrice: number, amount = quantity * unitPrice) => ({ description, quantity, unitPrice, amount });
  const rows = [invoice("P-1", "Pitama", 100), invoice("P-2", "Pitama", 50)];
  rows[0].details.items = [items("Cups", 2, 34.5), items("Soda", 3, 2)];
  rows[1].details.items = [items("Cups", 2, 38.5), items("Soda", 1, 45), items("Peanut", 4, 85.5, 256.5)];
  vi.mocked(fetch).mockImplementation(async () => Response.json({ rows, count: 2 }));
  await search();
  await userEvent.click(await tick("P-1"));
  await userEvent.click(await tick("P-2"));
  await userEvent.click(screen.getByRole("button", { name: "Preview" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText("2 at CA$34.50, 2 at CA$38.50").closest("tr")).toHaveTextContent("CA$146.00");
  expect(dialog.getAllByText(/^Listed separately: the prices are very different/)).toHaveLength(2);
  expect(dialog.getByText(/Quantity × unit price does not match the amount/)).toHaveTextContent("Peanut (invoice P-2)");
});

it("starts a new selection when the dates or the search change", async () => {
  await search();
  await userEvent.click(await tick("P-1"));
  chooseDates("2026-11-01", "2026-11-30", "From Date");
  await waitFor(() => expect(calls("page=0").at(-1)).toContain("from=2026-11-01&to=2026-11-30"));
  expect(await tick("P-1")).not.toBeChecked();
  expect(screen.getByRole("button", { name: "Preview" })).toBeDisabled();
});

it("keeps the ticks when an invoice is only opened to look at it", async () => {
  await search();
  await userEvent.click(await tick("P-1"));
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ receipt: pages[0][1] }));
  await userEvent.click(screen.getAllByRole("button", { name: "Edit" })[1]);
  await userEvent.click(await screen.findByRole("button", { name: /back|close|cancel/i }));
  expect(await tick("P-1")).toBeChecked();
});

it("says so when no completed invoice matches", async () => {
  await search();
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ rows: [] }));
  await userEvent.click(screen.getByRole("button", { name: "Select All" }));
  expect(await screen.findByText("No completed invoices match.")).toBeVisible();
});

it("shows why selecting all failed and keeps what was ticked", async () => {
  await search();
  await userEvent.click(await tick("P-1"));
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: "Too many invoices match. Choose dates to narrow them down." }, { status: 400 }));
  await userEvent.click(screen.getByRole("button", { name: "Select All" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Too many invoices match");
  expect(await tick("P-1")).toBeChecked();
});
