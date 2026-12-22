import { beforeEach, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ReceiptsPage from "./ReceiptsPage";
import { purchaseReceipt, receiptUploadFile } from "@tests/mocks/receipts";
import { mockViewport } from "@tests/mocks/viewport";
beforeEach(() => {
 vi.mocked(fetch).mockImplementation(async (url, options) => {
  if (options?.method === "PATCH") return Response.json({ receipt: { ...purchaseReceipt, status: "SAVED" } });
  if (String(url).includes(purchaseReceipt.id)) return Response.json({ receipt: purchaseReceipt });
  const completed = vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === "PATCH");
  return Response.json({ rows: [{ ...purchaseReceipt, status: completed ? "SAVED" : "DRAFT" }], count: 50 });
 });
});
it("marks a reviewed draft completed and returns to the list", async () => {
 render(<ReceiptsPage />);
 expect(await screen.findByText("Draft", { selector: "span" })).toBeVisible();
 await userEvent.click(screen.getByRole("button", { name: "Edit" }));
 await userEvent.click(await screen.findByRole("checkbox", { name: "I reviewed the original receipt" }));
 await userEvent.click(screen.getByRole("button", { name: "Save reviewed receipt" }));
 expect(await screen.findByText("Completed", { selector: "span" })).toBeVisible();
 expect(screen.getByRole("status")).toHaveTextContent("completed successfully");
 const save = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "PATCH");
 expect(JSON.parse(save![1]!.body as string)).toMatchObject({ reviewed: true, category: "Supplier Invoice" });
});
it("filters the full list and resets pagination when filters change", async () => {
 render(<ReceiptsPage />);
 await screen.findByRole("button", { name: "Edit" });
 await userEvent.click(screen.getByRole("button", { name: "Next" }));
 await waitFor(() => expect(String(vi.mocked(fetch).mock.lastCall?.[0])).toContain("page=1"));
 await userEvent.selectOptions(screen.getByLabelText("Category"), "Miscellaneous");
 await userEvent.selectOptions(screen.getByLabelText("Status"), "SAVED");
 await userEvent.type(screen.getByLabelText("Search invoices"), "Costco");
 await waitFor(() => {
  const params = new URL(String(vi.mocked(fetch).mock.lastCall?.[0]), "https://test.invalid").searchParams;
  expect(Object.fromEntries(params)).toEqual({ page: "0", category: "Miscellaneous", status: "SAVED", search: "Costco", from: "", to: "" });
 });
});


it("shows loading instead of an empty list while the initial request is pending", async () => {
 let finish!: (response: Response) => void;
 vi.mocked(fetch).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
 render(<ReceiptsPage />);
 expect(screen.getByRole("status")).toHaveTextContent("Loading invoices");
 expect(screen.queryByText("No vendor invoices found")).not.toBeInTheDocument();
 await act(async () => finish(Response.json({ rows: [purchaseReceipt], count: 1 })));
 expect(await screen.findByRole("button", { name: "Edit" })).toBeVisible();
});
it("shows the returned draft immediately and retains rows during a slow upload refresh", async () => {
 let finish!: (response: Response) => void;
 let uploaded = false;
 const draft = { ...purchaseReceipt, id: "00000000-0000-4000-8000-000000000002", details: { ...purchaseReceipt.details, vendor: "New vendor" } };
 vi.mocked(fetch).mockImplementation(async (_url, init) => {
  if (init?.method === "POST") { uploaded = true; return Response.json({ receipt: draft }); }
  if (uploaded) return new Promise(resolve => { finish = resolve; });
  return Response.json({ rows: [purchaseReceipt], count: 1 });
 });
 render(<ReceiptsPage />);
 await screen.findByRole("button", { name: "Edit" });
 await userEvent.click(screen.getByRole("button", { name: "Upload invoice" }));
 await userEvent.upload(screen.getByLabelText("Invoice file"), receiptUploadFile());
 await userEvent.click(screen.getByRole("button", { name: "Upload draft" }));
 await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
 expect(screen.getByText("New vendor")).toBeVisible();
 expect(screen.getByText("Bombay Foods")).toBeVisible();
 expect(screen.getByText("Updating invoices…")).toBeVisible();
 await act(async () => finish(Response.json({ rows: [draft, purchaseReceipt], count: 2 })));
 await waitFor(() => expect(screen.queryByText("Updating invoices…")).not.toBeInTheDocument());
});
it("opens a read-only summary inside the list and closes it again", async () => {
 render(<ReceiptsPage />);
 await userEvent.click(await screen.findByRole("button", { name: "Show summary" }));
 const summary = screen.getByRole("region", { name: "Summary of Bombay Foods" });
 expect(summary).toHaveTextContent("Rice");
 expect(summary).toHaveTextContent("INV-104");
 expect(summary.querySelector("input")).toBeNull();
 expect(screen.getByRole("link", { name: "Open original" })).toHaveAttribute("href", `/api/receipts/${purchaseReceipt.id}?original=1`);
 await userEvent.click(screen.getByRole("button", { name: "Hide summary" }));
 expect(screen.queryByRole("region", { name: "Summary of Bombay Foods" })).not.toBeInTheDocument();
 await userEvent.click(screen.getByText("Bombay Foods"));
 expect(screen.getByRole("region", { name: "Summary of Bombay Foods" })).toBeVisible();
});

it("shows the invoice date and upload date in their own columns, and No date when the invoice date is missing", async () => {
 vi.mocked(fetch).mockResolvedValue(Response.json({ rows: [{ ...purchaseReceipt, id: "undated", created_at: "2026-12-16T03:30:00Z", details: { ...purchaseReceipt.details, date: "" } }, purchaseReceipt], count: 2 }));
 render(<ReceiptsPage />);
 expect(await screen.findByText("No date")).toBeVisible();
 expect(screen.getAllByRole("columnheader").map(head => head.textContent)).toEqual(["Invoice #", "Invoice Date", "Vendor", "Uploaded", "Category", "Total", "Status", "Actions"]);
 // Uploaded at 10:30 pm in Toronto, so it is still Dec 15 there. It appears once, in its own column.
 expect(screen.getAllByText("Dec 15, 2026")).toHaveLength(1);
 // The other invoice was dated and uploaded on the same day.
 expect(screen.getAllByText("Oct 30, 2026")).toHaveLength(2);
});

it("uses cards instead of the wide table on laptops narrower than 1440px", async () => {
 mockViewport(1280);
 render(<ReceiptsPage />);
 expect(await screen.findByText("Uploaded")).toBeVisible();
 expect(screen.getByText("Invoice Date")).toBeVisible();
 expect(screen.queryByRole("columnheader")).not.toBeInTheDocument();
});
