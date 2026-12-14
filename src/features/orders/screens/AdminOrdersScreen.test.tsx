import { expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import AdminOrders from "@/features/orders/screens/AdminOrdersScreen";
import { db, queryResult, router } from "@tests/mocks/supabase";
import { branch, order } from "@tests/mocks/fixtures";
import { mockViewport } from "@tests/mocks/viewport";

it("opens pickup review when admin selects Completed for a ready order", async () => {
  const query = queryResult([{...order, status:"READY", locations:{name:branch.name}, pickup_requests:[]}], null, 1);
  db.from.mockImplementation(table => table === "locations" ? queryResult([branch]) : query);
  render(<AdminOrders/>);
  await userEvent.selectOptions(await screen.findByLabelText(`Status for order ${order.order_number}`), "COMPLETED");
  expect(router.push).toHaveBeenCalledWith(`/admin/orders/${order.id}?pickup=1`);
  expect(query.update).not.toHaveBeenCalled();
});

it("admin tablet cards keep status updates and pickup approval available",async()=>{
  mockViewport(900);const query=queryResult([{...order,status:"SUBMITTED",locations:{name:branch.name},pickup_requests:[{status:"APPROVED",requested_at:"2026-10-12"}]}],null,1);
  db.from.mockImplementation(table=>table==="locations"?queryResult([branch]):query);
  render(<AdminOrders/>);await screen.findByText(`Order #${order.order_number}`);
  expect(screen.queryByRole("table")).not.toBeInTheDocument();
  expect(screen.getByText("Approved")).toBeVisible();
  expect(screen.getByRole("link",{name:"View Order"})).toHaveAttribute("href",`/admin/orders/${order.id}`);
  await userEvent.selectOptions(screen.getByLabelText(`Status for order ${order.order_number}`),"PREPARING");
  expect(query.update).toHaveBeenCalledWith({status:"PREPARING"});
});

it("admin order approval remains a separate column",async()=>{
  db.from.mockReturnValue(queryResult([{...order,locations:{name:branch.name},pickup_requests:[{status:"APPROVED",requested_at:"2026-10-12"}]}],null,1));render(<AdminOrders/>);expect(await screen.findByText("Approved")).toBeVisible();expect(screen.getByRole("columnheader",{name:"Pickup Approval"})).toBeVisible();
});

it("filters branch orders by branch and date before pagination",async()=>{
  const query=queryResult([],null,0);
  db.from.mockImplementation(table=>table==="locations"?queryResult([branch]):query);
  render(<AdminOrders/>);await screen.findByRole("option",{name:branch.name});
  await userEvent.selectOptions(screen.getByLabelText("Branch"),branch.id);
  await waitFor(()=>expect(query.eq).toHaveBeenCalledWith("location_id",branch.id));
  fireEvent.change(screen.getByLabelText("Order Date"),{target:{value:"2026-10-01"}});
  await waitFor(()=>expect(query.gte).toHaveBeenCalledWith("order_date","2026-10-01"));
  expect(query.lte).toHaveBeenCalledWith("order_date","2026-10-01");
  expect(screen.queryByLabelText("To Date")).not.toBeInTheDocument();
  expect(query.range).toHaveBeenLastCalledWith(0,24);
});

it.each([390,820,1280])("shows completed pickup date without a status dropdown at %spx",async width=>{
  mockViewport(width);
  const completed={...order,status:"COMPLETED",pickup_date:"2026-10-14",created_at:"2026-10-12T12:00:00Z",locations:{name:branch.name},pickup_requests:[]};
  db.from.mockImplementation(table=>table==="locations"?queryResult([branch]):queryResult([completed],null,1));
  render(<AdminOrders/>);
  expect(await screen.findByText("Completed",{ignore:"option"})).toBeVisible();
  expect(screen.queryByLabelText(`Status for order ${order.order_number}`)).not.toBeInTheDocument();
  if(width===1280){
    expect(screen.getByRole("columnheader",{name:"Pickup Date"})).toBeVisible();
    expect(screen.getByText("Oct 14, 2026")).toBeVisible();
    expect(screen.getByText("Oct 12, 2026")).toBeVisible();
  } else {
    expect(screen.getByText(/Pickup: Oct 14, 2026/)).toBeVisible();
    expect(screen.getByText(/Submitted: Oct 12, 2026/)).toBeVisible();
  }
  expect(screen.queryByText(/8:00 AM/)).not.toBeInTheDocument();
});

it("filters by the statuses branches see, plus orders waiting for the kitchen",async()=>{
  const query=queryResult([],null,0);
  db.from.mockImplementation(table=>table==="locations"?queryResult([branch]):query);
  render(<AdminOrders/>);
  await userEvent.selectOptions(await screen.findByLabelText("Status"),"READY");
  await waitFor(()=>expect(query.eq).toHaveBeenCalledWith("status","READY"));
  await userEvent.selectOptions(screen.getByLabelText("Status"),"Needs review");
  await waitFor(()=>expect(query.or).toHaveBeenCalledWith(expect.stringContaining("stock_review_status.eq.PENDING")));
});

it.each([
  [{stock_review_status:"PENDING"},"Needs review"],[{delete_request_status:"PENDING"},"Delete requested"],
])("sends an order with an open question to its review instead of a status change",async(review,label)=>{
  db.from.mockImplementation(table=>table==="locations"?queryResult([branch]):queryResult([{...order,status:"PREPARING",...review,locations:{name:branch.name},pickup_requests:[]}],null,1));
  render(<AdminOrders/>);
  expect(await screen.findByText(label,{ignore:"option"})).toBeVisible();
  expect(screen.getByRole("link",{name:"Review"})).toHaveAttribute("href",`/admin/orders/${order.id}`);
  expect(screen.queryByLabelText(`Status for order ${order.order_number}`)).not.toBeInTheDocument();
});

it("explains how to continue when central stock is too low for Ready",async()=>{
  const query=queryResult([{...order,status:"PREPARING",locations:{name:branch.name},pickup_requests:[]}],null,1);
  query.update.mockReturnValue(queryResult(null,{message:"Insufficient stock for item 123: 0 available, 5 fulfilled."}));
  db.from.mockImplementation(table=>table==="locations"?queryResult([branch]):query);
  render(<AdminOrders/>);
  await userEvent.selectOptions(await screen.findByLabelText(`Status for order ${order.order_number}`),"READY");
  expect(await screen.findByText(/choose Review Order/)).toBeVisible();
});

it("shows an empty pickup date for a ready order and keeps its status selector",async()=>{
  mockViewport(1280);
  db.from.mockImplementation(table=>table==="locations"?queryResult([branch]):queryResult([{...order,status:"READY",pickup_date:null,locations:{name:branch.name},pickup_requests:[]}],null,1));
  render(<AdminOrders/>);
  expect(await screen.findByLabelText(`Status for order ${order.order_number}`)).toBeEnabled();
  expect(screen.getByRole("columnheader",{name:"Pickup Date"})).toBeVisible();
  const index=screen.getAllByRole("columnheader").findIndex(header=>header.textContent==="Pickup Date");
  expect(screen.getByRole("row",{name:/#12/}).querySelectorAll("td")[index]).toHaveTextContent("—");
});

it.each([390,1280])("deletes an order from the list without opening it at %spx",async width=>{
  mockViewport(width);router.push.mockClear();
  const query=queryResult([{...order,status:"PREPARING",locations:{name:branch.name},pickup_requests:[]}],null,1);
  db.from.mockImplementation(table=>table==="locations"?queryResult([branch]):query);
  db.rpc.mockReturnValue(queryResult(null));
  render(<AdminOrders/>);
  await userEvent.click(await screen.findByRole("button",{name:`Delete order ${order.order_number}`}));
  expect(db.rpc).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button",{name:"Delete Order"}));
  expect(await screen.findByText(`Order #${order.order_number} was deleted.`)).toBeVisible();
  expect(db.rpc).toHaveBeenCalledWith("delete_order_as_admin",{p_order_id:order.id,p_reason:""});
  expect(router.push).not.toHaveBeenCalled();
});

it("offers no delete for completed orders, and keeps the dialog open when a delete is refused",async()=>{
  const query=queryResult([{...order,status:"SUBMITTED",locations:{name:branch.name},pickup_requests:[]},{...order,id:"done",order_number:99,status:"COMPLETED",locations:{name:branch.name},pickup_requests:[]}],null,2);
  db.from.mockImplementation(table=>table==="locations"?queryResult([branch]):query);
  db.rpc.mockReturnValue(queryResult(null,{message:"Completed or invoiced orders cannot be deleted."}));
  render(<AdminOrders/>);
  await userEvent.click(await screen.findByRole("button",{name:`Delete order ${order.order_number}`}));
  expect(screen.queryByRole("button",{name:"Delete order 99",hidden:true})).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button",{name:"Delete Order"}));
  expect(await screen.findByRole("alert")).toHaveTextContent("cannot be deleted");
  expect(screen.queryByText(/was deleted/)).not.toBeInTheDocument();
});
