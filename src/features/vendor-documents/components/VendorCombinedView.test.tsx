import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ReceiptsPage from "./ReceiptsPage";
import { chooseDates } from "@tests/mocks/calendar";
import { purchaseReceipt } from "@tests/mocks/receipts";
import type { PurchaseReceipt } from "../domain";

const invoice = (id: string, vendor: string, total: number, extra: Partial<PurchaseReceipt> = {}, currency = "CAD"): PurchaseReceipt => ({ ...purchaseReceipt, status: "SAVED", id, ...extra, details: { ...purchaseReceipt.details, vendor, invoiceNumber: id, total, currency } });
const rows = [invoice("P-1", "PITAMA FOODS", 100), invoice("P-2", "Pitama Foods Inc", 50), invoice("P-3", "Pitama", 25), invoice("U-1", "CadFour", 7, {}, "USD"), invoice("D-1", "Pitama", 999, { status: "DRAFT" })];
const periodCalls = () => vi.mocked(fetch).mock.calls.map(([url]) => String(url)).filter(url => url.includes("/period?"));
beforeEach(() => {
  vi.mocked(fetch).mockImplementation(async url => String(url).includes("/period?") ? Response.json({ rows }) : Response.json({ rows: [purchaseReceipt], count: 1 }));
});
async function open() {
  render(<ReceiptsPage />);
  await userEvent.click(await screen.findByRole("button", { name: "Combined by Vendor" }));
  await screen.findByRole("button", { name: /Preview Pitama$/ });
}

it("combines a vendor's spellings, starting with this month, and leaves drafts out", async () => {
  await open();
  const params = new URL(periodCalls()[0], "https://app.test").searchParams;
  expect(params.get("from")).toMatch(/-01$/);
  const row = screen.getByRole("button", { name: "Preview PITAMA FOODS" }).closest("tr")!;
  expect(row).toHaveTextContent("Also Pitama Foods Inc");
  expect(row).toHaveTextContent("150.00");
  expect(screen.getByText(/1 draft in these dates is not included/)).toBeVisible();
});

it("reloads for the chosen From and To dates and clears the selection", async () => {
  await open();
  await userEvent.click(screen.getByRole("checkbox", { name: "Select Pitama" }));
  chooseDates("2026-11-01", "2026-11-30", "From Date");
  await waitFor(() => expect(periodCalls().at(-1)).toContain("from=2026-11-01&to=2026-11-30"));
  await screen.findByRole("button", { name: /Preview Pitama$/ });
  expect(screen.queryByRole("group", { name: "Selected vendors" })).not.toBeInTheDocument();
});

it("lets the user join similar vendors, and leave an invoice out of the preview", async () => {
  await open();
  await userEvent.click(screen.getByRole("checkbox", { name: "Select PITAMA FOODS" }));
  // US dollars cannot be added to Canadian dollars.
  expect(screen.getByRole("checkbox", { name: "Select CadFour in USD" })).toBeDisabled();
  await userEvent.click(screen.getByRole("checkbox", { name: "Select Pitama" }));
  await userEvent.click(screen.getByRole("button", { name: "Preview Combined" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText(/3 invoices combined/)).toBeVisible();
  expect(dialog.getByText("Total", { selector: "dt" }).parentElement).toHaveTextContent("175.00");
  // Rice: 2 on each of the three invoices.
  expect(within(dialog.getByRole("region", { name: "Items" })).getByText("Rice").closest("tr")).toHaveTextContent("6");
  await userEvent.click(dialog.getByRole("checkbox", { name: "Include invoice P-1" }));
  expect(dialog.getByText("Total", { selector: "dt" }).parentElement).toHaveTextContent("75.00");
  expect(dialog.getByText("Invoices (2 of 3)")).toBeVisible();
  for (const id of ["P-2", "P-3"]) await userEvent.click(dialog.getByRole("checkbox", { name: `Include invoice ${id}` }));
  expect(dialog.getByText(/Tick at least one invoice/)).toBeVisible();
});

it("shows an error with a way to try again", async () => {
  vi.mocked(fetch).mockImplementation(async url => String(url).includes("/period?") ? Response.json({ error: "Unable to load the invoices for these dates. Try again." }, { status: 400 }) : Response.json({ rows: [], count: 0 }));
  render(<ReceiptsPage />);
  await userEvent.click(await screen.findByRole("button", { name: "Combined by Vendor" }));
  expect(await screen.findByText(/Unable to load the invoices/)).toBeVisible();
  vi.mocked(fetch).mockResolvedValue(Response.json({ rows }));
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByRole("button", { name: "Preview PITAMA FOODS" })).toBeVisible();
});
