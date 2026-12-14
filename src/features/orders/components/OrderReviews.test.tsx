import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OrderDetail } from "@/features/orders/components/OrderDetail";
import { DeleteOrderDialog } from "@/features/orders/components/DeleteOrderDialog";
import { canDeleteOrder } from "@/features/orders/review";
import { db, queryResult, router } from "@tests/mocks/supabase";
import { branch, invoiceLine, item, order } from "@tests/mocks/fixtures";
import type { Order } from "@/lib/supabase/types";

const line = { ...invoiceLine, item_id: item.id, quantity: 10, fulfilled_quantity: 10, catalog_items: { name: item.name, unit_type: "Bucket", available_stock: 4 } };
const within_stock = { ...line, id: "line-2", item_id: "other", quantity: 2, fulfilled_quantity: 2, catalog_items: { name: "Sambar", unit_type: "Can", available_stock: 9 } };
function show(changes: Partial<Order>, canEdit: boolean, lines: unknown[] = [line, within_stock]) {
  const record = { ...order, status: "SUBMITTED", locations: { name: branch.name }, weekly_invoices: null, ...changes };
  db.from.mockImplementation((table) => queryResult(table === "orders" ? record : table === "order_lines" ? lines : []));
  return render(<OrderDetail orderId={order.id} canEdit={canEdit} />);
}
beforeEach(() => { db.rpc.mockReturnValue(queryResult(null)); });

it("lets the kitchen approve part of an order above stock, with the other items unchanged", async () => {
  show({ stock_review_status: "PENDING" }, true);
  expect(await screen.findByText(`${item.name}: 10 ordered, 4 in stock`)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Change Quantities" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText(/1 other item is within stock/)).toBeVisible();
  const quantity = dialog.getByLabelText(`Approved quantity for ${item.name}`);
  expect(quantity).toHaveValue(10);
  await userEvent.click(dialog.getByRole("button", { name: "Stock only (4)" }));
  expect(quantity).toHaveValue(4);
  await userEvent.clear(quantity); await userEvent.type(quantity, "7");
  await userEvent.type(dialog.getByLabelText("Note for the branch"), "Rest tomorrow");
  await userEvent.click(dialog.getByRole("button", { name: "Save Quantities" }));
  await waitFor(() => expect(db.rpc).toHaveBeenCalledWith("review_order_stock", {
    p_order_id: order.id, p_note: "Rest tomorrow", p_expected_updated_at: order.updated_at,
    p_lines: [{ line_id: line.id, quantity: 7, stock: 4 }, { line_id: "line-2", quantity: 2, stock: 9 }],
  }));
});

it("lets the kitchen reject an order it cannot supply", async () => {
  show({ stock_review_status: "PENDING" }, true);
  await userEvent.click(await screen.findByRole("button", { name: "Reject Order" }));
  const orders = queryResult({ ...order, status: "CANCELLED", locations: null, weekly_invoices: null });
  db.from.mockImplementation((table) => table === "orders" ? orders : queryResult([]));
  await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Reject Order" }));
  await waitFor(() => expect(orders.update).toHaveBeenCalledWith({ status: "CANCELLED" }));
  expect(db.rpc).not.toHaveBeenCalled();
});

it("shows the new stock when it changed during the review", async () => {
  show({ stock_review_status: "PENDING" }, true);
  await userEvent.click(await screen.findByRole("button", { name: "Change Quantities" }));
  const record = { ...order, status: "SUBMITTED", stock_review_status: "PENDING", locations: null, weekly_invoices: null };
  const changed = { ...line, catalog_items: { ...line.catalog_items, available_stock: 1 } };
  db.from.mockImplementation((table) => queryResult(table === "orders" ? record : table === "order_lines" ? [changed, within_stock] : []));
  db.rpc.mockReturnValue(queryResult(null, { message: "Central stock changed while you were reviewing. Check the new numbers and save again." }));
  const dialog = within(screen.getByRole("dialog"));
  await userEvent.click(dialog.getByRole("button", { name: "Save Quantities" }));
  expect(await dialog.findByText(/Central stock changed while you were reviewing/)).toBeVisible();
  expect(dialog.getByRole("button", { name: "Stock only (1)" })).toBeVisible();
});

it.each([["SUBMITTED", "PENDING"], ["PREPARING", "PENDING"], ["PREPARING", null]] as const)("lets an order above stock be marked Ready without a review (%s, %s)", async (status, stock_review_status) => {
  show({ status, stock_review_status }, true);
  expect(await screen.findByText("This order is above central stock.")).toBeVisible();
  expect(screen.getByRole("button", { name: "Change Quantities" })).toBeVisible();
  expect(screen.queryAllByRole("button", { name: "Mark as Preparing" })).toHaveLength(status === "SUBMITTED" ? 1 : 0);
  const orders = queryResult({ ...order, status: "READY", locations: null, weekly_invoices: null });
  db.from.mockImplementation((table) => table === "orders" ? orders : queryResult([]));
  await userEvent.click(screen.getByRole("button", { name: "Mark as Ready" }));
  await waitFor(() => expect(orders.update).toHaveBeenCalledWith({ status: "READY" }));
});

it("does not warn when the order fits central stock", async () => {
  show({}, true, [within_stock]);
  expect(await screen.findByRole("button", { name: "Mark as Preparing" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Change Quantities" })).not.toBeInTheDocument();
});

it("tells the branch that the order is waiting, then what it will get", async () => {
  const { unmount } = show({ stock_review_status: "PENDING" }, false);
  expect(await screen.findByText("You ordered more than central stock shows.")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Change Quantities" })).not.toBeInTheDocument();
  unmount();
  show({ stock_review_status: "APPROVED", stock_review_note: "Rest tomorrow" }, false, [{ ...line, fulfilled_quantity: 7 }]);
  expect(await screen.findByText(`${item.name}: 7 of 10`)).toBeVisible();
  expect(screen.getByText("Note: Rest tomorrow")).toBeVisible();
});

it("deletes a submitted order at once and returns to the list", async () => {
  db.rpc.mockReturnValue(queryResult("DELETED"));
  show({}, false);
  await userEvent.click(await screen.findByRole("button", { name: "Delete Order" }));
  await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete Order" }));
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/branch/invoices"));
  expect(db.rpc).toHaveBeenCalledWith("request_order_delete", { p_order_id: order.id, p_reason: "" });
});

it("asks the kitchen to delete a prepared order, with the reason", async () => {
  db.rpc.mockReturnValue(queryResult("PENDING"));
  const push = router.push; push.mockClear();
  show({ status: "READY" }, false);
  await userEvent.click(await screen.findByRole("button", { name: "Ask to Delete Order" }));
  const dialog = within(screen.getByRole("dialog"));
  await userEvent.type(dialog.getByLabelText("Reason"), "Ordered twice");
  await userEvent.click(dialog.getByRole("button", { name: "Send Request" }));
  await waitFor(() => expect(db.rpc).toHaveBeenCalledWith("request_order_delete", { p_order_id: order.id, p_reason: "Ordered twice" }));
  expect(push).not.toHaveBeenCalled();
});

it("stops pickup and preparation while a delete request is open", async () => {
  const request = { delete_request_status: "PENDING", delete_request_reason: "Ordered twice", delete_requested_at: "2026-10-12T12:00:00Z" } as const;
  const { unmount } = show({ status: "READY", ...request }, false);
  expect(await screen.findByText("Delete request sent")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Review Pickup" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Ask to Delete Order" })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Withdraw Request" }));
  expect(db.rpc).toHaveBeenCalledWith("withdraw_order_delete", { p_order_id: order.id });
  unmount();
  show({ status: "PREPARING", ...request }, true);
  expect(await screen.findByText("Ordered twice", { exact: false })).toBeVisible();
  expect(screen.queryByRole("button", { name: /Mark as/ })).not.toBeInTheDocument();
  await userEvent.type(screen.getByLabelText("Note for the branch"), "Already packed");
  await userEvent.click(screen.getByRole("button", { name: "Keep Order" }));
  expect(db.rpc).toHaveBeenCalledWith("review_order_delete", { p_order_id: order.id, p_approve: false, p_note: "Already packed" });
});

it("returns the kitchen to the list after approving a delete request", async () => {
  show({ status: "READY", delete_request_status: "PENDING" }, true);
  await userEvent.click(await screen.findByRole("button", { name: "Approve and Delete" }));
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/admin/orders"));
});

it("says so when the order was deleted meanwhile", async () => {
  db.from.mockImplementation((table) => queryResult(table === "orders" ? null : []));
  render(<OrderDetail orderId={order.id} canEdit={false} />);
  expect(await screen.findByText(/It may have been deleted/)).toBeVisible();
});

it("keeps the dialog open with the reason when a delete is refused", async () => {
  db.rpc.mockReturnValue(queryResult(null, { message: "Completed or invoiced orders cannot be deleted." }));
  const onDone = vi.fn(), openRow = vi.fn();
  render(<div onClick={openRow}><DeleteOrderDialog order={{ ...order, status: "SUBMITTED" }} trigger={<button>Delete</button>} onDone={onDone} /></div>);
  await userEvent.click(screen.getByRole("button", { name: "Delete" }));
  await userEvent.click(screen.getByRole("button", { name: "Delete Order" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("cannot be deleted");
  expect(onDone).not.toHaveBeenCalled();
  expect(openRow).not.toHaveBeenCalled();
});

it.each([
  [{ status: "SUBMITTED" }, true], [{ status: "PREPARING" }, true], [{ status: "READY" }, true], [{ status: "CANCELLED" }, true],
  [{ status: "COMPLETED" }, false], [{ status: "READY", pickup_approval_status: "PENDING" }, false],
  [{ status: "READY", delete_request_status: "PENDING" }, false], [{ status: "CANCELLED", weekly_invoice_id: "invoice" }, false],
])("offers deletion for %o: %s", (changes, allowed) => {
  expect(canDeleteOrder({ ...order, ...changes } as Order)).toBe(allowed);
});

it("lets an admin delete a Ready order at once, saying its stock comes back", async () => {
  db.rpc.mockReturnValue(queryResult(null));
  show({ status: "READY" }, true);
  await userEvent.click(await screen.findByRole("button", { name: "Delete Order" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText(/go back into central stock/)).toBeVisible();
  await userEvent.type(dialog.getByLabelText("Reason"), "Duplicate");
  await userEvent.click(dialog.getByRole("button", { name: "Delete Order" }));
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/admin/orders"));
  expect(db.rpc).toHaveBeenCalledWith("delete_order_as_admin", { p_order_id: order.id, p_reason: "Duplicate" });
});

it("answers a branch's delete request in its own panel, not with a second delete button", async () => {
  show({ status: "READY", delete_request_status: "PENDING" }, true);
  expect(await screen.findByRole("button", { name: "Approve and Delete" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Delete Order" })).not.toBeInTheDocument();
});
