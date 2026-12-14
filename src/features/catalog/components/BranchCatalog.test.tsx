import { beforeEach, expect, it } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BranchOrderForm } from "@/features/orders/components/BranchOrderForm";
import { db, queryResult } from "@tests/mocks/supabase";
import { catalogFilterItems, item, profile, workspace } from "@tests/mocks/fixtures";

const choices = (rows: { item_id: string }[], error: { message: string; code?: string } | null = null) => {
  const query = queryResult(rows);
  query.insert.mockReturnValue(queryResult(null, error));
  query.delete.mockReturnValue(queryResult(null, error));
  return query;
};
function setup(query = choices([]), items: unknown[] = catalogFilterItems) {
  db.from.mockImplementation(table => table === "branch_hidden_items" ? query : table === "profiles" ? queryResult(profile) : queryResult(items));
  db.rpc.mockReturnValue(queryResult(workspace));
  return query;
}
const quantity = () => screen.queryByLabelText(`Order quantity for ${item.name}`);
const toggle = () => screen.findByRole("switch", { name: `Show ${item.name} in Place Order` });
const open = async (tab: string) => userEvent.click(await screen.findByRole("button", { name: tab }));

beforeEach(() => { db.auth.getUser.mockResolvedValue({ data: { user: { id: profile.id } }, error: null }); });

it("shows every item until the branch turns one off, and brings it back when turned on", async () => {
  const query = setup();
  render(<BranchOrderForm />);
  await screen.findByLabelText(`Order quantity for ${item.name}`);
  await open("My Catalog");
  expect(screen.getAllByRole("switch").every(control => control.getAttribute("aria-checked") === "true")).toBe(true);
  await userEvent.click(await toggle());
  await waitFor(async () => expect(await toggle()).not.toBeChecked());
  expect(query.insert).toHaveBeenCalledWith({ item_id: item.id });
  await open("Order");
  expect(quantity()).not.toBeInTheDocument();
  expect(screen.getByText("Paper Bag")).toBeVisible();
  await open("My Catalog");
  await userEvent.click(await toggle());
  await waitFor(async () => expect(await toggle()).toBeChecked());
  await open("Order");
  expect(quantity()).toBeVisible();
});

it("takes an item that is turned off out of the order being made", async () => {
  setup();
  render(<BranchOrderForm />);
  await userEvent.type(await screen.findByLabelText(`Order quantity for ${item.name}`), "3");
  await open("My Catalog");
  await userEvent.click(await toggle());
  expect(await screen.findByText("3 taken out of the order you’re making")).toBeVisible();
  await open("Order");
  expect(screen.queryByRole("button", { name: "Place Order" })).not.toBeInTheDocument();
  await open("My Catalog");
  await userEvent.click(await toggle());
  await waitFor(async () => expect(await toggle()).toBeChecked());
  await open("Order");
  expect(quantity()).toHaveValue(3);
});

it("keeps the switch as it was and says so when saving fails", async () => {
  setup(choices([], { message: "offline" }));
  render(<BranchOrderForm />);
  await open("My Catalog");
  await userEvent.click(await toggle());
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Not saved, so it is still on.");
  expect(alert.closest("li")).toHaveTextContent(item.name);
  expect(await toggle()).toBeChecked();
});

it("keeps saving when the branch switches tabs, and holds the order until it is done", async () => {
  const query = setup();
  let finish = () => {};
  query.insert.mockReturnValue(new Promise(resolve => { finish = () => resolve({ data: null, error: null }); }));
  render(<BranchOrderForm />);
  await userEvent.type(await screen.findByLabelText(`Order quantity for ${item.name}`), "3");
  await open("My Catalog");
  await userEvent.click(await toggle());
  await userEvent.click(await toggle());
  await open("Order");
  expect(screen.getByRole("button", { name: "Place Order" })).toBeDisabled();
  await act(async () => finish());
  await waitFor(() => expect(quantity()).not.toBeInTheDocument());
  expect(query.insert).toHaveBeenCalledTimes(1);
  expect(query.delete).not.toHaveBeenCalled();
});

it("still shows a failed change after switching tabs", async () => {
  const query = setup();
  let fail = () => {};
  query.insert.mockReturnValue(new Promise(resolve => { fail = () => resolve({ data: null, error: { message: "offline" } }); }));
  render(<BranchOrderForm />);
  await open("My Catalog");
  await userEvent.click(await toggle());
  await open("Order");
  await act(async () => fail());
  expect(screen.getByText(/A change in My Catalog was not saved/)).toBeVisible();
  await open("My Catalog");
  expect(screen.getByRole("alert")).toHaveTextContent("Not saved");
});

it("still takes orders when the branch's choices cannot be loaded", async () => {
  db.from.mockImplementation(table => table === "branch_hidden_items" ? queryResult(null, { message: "missing" }) : table === "profiles" ? queryResult(profile) : queryResult([item]));
  db.rpc.mockReturnValue(queryResult(workspace));
  render(<BranchOrderForm />);
  await userEvent.type(await screen.findByLabelText(`Order quantity for ${item.name}`), "2");
  expect(screen.getByText(/Your catalog choices could not be loaded/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Place Order" })).toBeEnabled();
  await open("My Catalog");
  expect(screen.queryByRole("switch")).not.toBeInTheDocument();
});

it("treats an item already turned off elsewhere as turned off", async () => {
  setup(choices([], { message: "duplicate key", code: "23505" }));
  render(<BranchOrderForm />);
  await open("My Catalog");
  await userEvent.click(await toggle());
  await waitFor(async () => expect(await toggle()).not.toBeChecked());
});

it("points to the catalog when everything is turned off", async () => {
  setup(choices([{ item_id: item.id }]), [item]);
  render(<BranchOrderForm />);
  expect(await screen.findByText("All items are turned off")).toBeVisible();
  await open("Open My Catalog");
  expect(within(screen.getByRole("list")).getByRole("switch")).not.toBeChecked();
});
