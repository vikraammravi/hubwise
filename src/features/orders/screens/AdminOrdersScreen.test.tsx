import { chooseDate } from "@tests/mocks/calendar";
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
  chooseDate("Order Date","2026-10-01");
  await waitFor(()=>expect(query.gte).toHaveBeenCalledWith("order_date","2026-10-01"));
  expect(query.lte).toHaveBeenCalledWith("order_date","2026-10-01");
  expect(screen.queryByLabelText("To Date")).not.toBeInTheDocument();
  expect(query.range).toHaveBeenLastCalledWith(0,24);
});

it.each([390,820,1440])("shows completed pickup date without a status dropdown at %spx",async width=>{
  mockViewport(width);
  const completed={...order,status:"COMPLETED",pickup_date:"2026-10-14",created_at:"2026-10-12T12:00:00Z",locations:{name:branch.name},pickup_requests:[]};
  db.from.mockImplementation(table=>table==="locations"?queryResult([branch]):queryResult([completed],null,1));
  render(<AdminOrders/>);
  expect(await screen.findByText("Completed",{ignore:"option"})).toBeVisible();
  expect(screen.queryByLabelText(`Status for order ${order.order_number}`)).not.toBeInTheDocument();
  if(width===1440){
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
  await userEvent.selectOptions(screen.getByLabelText("Status"),"Needs approval");
  await waitFor(()=>expect(query.or).toHaveBeenCalledWith("delete_request_status.eq.PENDING,pickup_approval_status.eq.PENDING"));
});

it("sends an order with a delete request to its review instead of a status change",async()=>{
  db.from.mockImplementation(table=>table==="locations"?queryResult([branch]):queryResult([{...order,status:"PREPARING",delete_request_status:"PENDING",locations:{name:branch.name},pickup_requests:[]}],null,1));
  render(<AdminOrders/>);
  expect(await screen.findByText("Delete requested")).toBeVisible();
  expect(screen.getByRole("link",{name:"Review"})).toHaveAttribute("href",`/admin/orders/${order.id}`);
  expect(screen.queryByLabelText(`Status for order ${order.order_number}`)).not.toBeInTheDocument();
});

it.each([390,1440])("marks an order above stock Ready with one tap at %spx",async width=>{
  mockViewport(width);router.push.mockClear();
  const query=queryResult([{...order,status:"SUBMITTED",stock_review_status:"PENDING",locations:{name:branch.name},pickup_requests:[]}],null,1);
  db.from.mockImplementation(table=>table==="locations"?queryResult([branch]):query);
  render(<AdminOrders/>);
  expect(await screen.findByText("Above stock")).toBeVisible();
  await userEvent.click(screen.getByRole("button",{name:`Mark order ${order.order_number} Ready`}));
  expect(query.update).toHaveBeenCalledWith({status:"READY"});
  expect(router.push).not.toHaveBeenCalled();
});

const changedPickup={id:"request",status:"PENDING",return_status:null,requested_at:"2026-12-13",reason:"Busy weekend",pickup_request_lines:[
  {order_line_id:"more",prepared_quantity:3,pickup_quantity:5,catalog_items:{name:"Dosa Batter"}},
  {order_line_id:"less",prepared_quantity:4,pickup_quantity:1,catalog_items:{name:"Sambar"}},
  {order_line_id:"same",prepared_quantity:2,pickup_quantity:2,catalog_items:{name:"Kurma"}},
]};
it.each([390,1440])("shows what changed at pickup and approves it with one tap at %spx",async width=>{
  mockViewport(width);router.push.mockClear();
  db.from.mockImplementation(table=>table==="locations"?queryResult([branch]):queryResult([{...order,status:"READY",pickup_approval_status:"PENDING",locations:{name:branch.name},pickup_requests:[changedPickup]}],null,1));
  db.rpc.mockReturnValue(queryResult("APPROVED"));
  render(<AdminOrders/>);
  expect(await screen.findByText("Dosa Batter: 3 → 5")).toBeVisible();
  expect(screen.getByText("Sambar: 4 → 1")).toBeVisible();
  expect(screen.queryByText(/Kurma/)).not.toBeInTheDocument();
  expect(screen.getByText("Note: Busy weekend")).toBeVisible();
  await userEvent.click(screen.getByRole("button",{name:`Approve pickup for order ${order.order_number}`}));
  expect(db.rpc).toHaveBeenCalledWith("review_pickup",{p_request_id:"request",p_approve:true,p_note:"",p_returns:{less:true}});
  expect(await screen.findByText(`Pickup for order #${order.order_number} was approved.`)).toBeVisible();
  expect(router.push).not.toHaveBeenCalled();
});

it.each([[1024,0],[1280,0],[1439,0],[1440,1]])("uses cards where the table would hide its buttons: %spx",async(width,tables)=>{
  mockViewport(width);
  db.from.mockImplementation(table=>table==="locations"?queryResult([branch]):queryResult([{...order,status:"SUBMITTED",locations:{name:branch.name},pickup_requests:[]}],null,1));
  render(<AdminOrders/>);
  expect(await screen.findByRole("button",{name:`Mark order ${order.order_number} Ready`})).toBeVisible();
  expect(screen.queryAllByRole("table")).toHaveLength(tables);
});

it("does not open the order when it is tapped again while saving",async()=>{
  mockViewport(1440);router.push.mockClear();
  const query=queryResult([{...order,status:"SUBMITTED",locations:{name:branch.name},pickup_requests:[]}],null,1);
  db.from.mockImplementation(table=>table==="locations"?queryResult([branch]):query);
  query.update.mockReturnValue({eq:()=>new Promise(()=>{})});
  render(<AdminOrders/>);
  const ready=await screen.findByRole("button",{name:`Mark order ${order.order_number} Ready`});
  await userEvent.click(ready);
  expect(ready).toBeDisabled();
  // Browsers send a click on a disabled, click-through button to what is behind it.
  fireEvent.click(ready.parentElement!);
  expect(router.push).not.toHaveBeenCalled();
  expect(query.update).toHaveBeenCalledTimes(1);
});

it("says why when a pickup cannot be approved",async()=>{
  db.from.mockImplementation(table=>table==="locations"?queryResult([branch]):queryResult([{...order,status:"READY",pickup_approval_status:"PENDING",locations:{name:branch.name},pickup_requests:[changedPickup]}],null,1));
  db.rpc.mockReturnValue(queryResult(null,{message:"Request is no longer pending."}));
  render(<AdminOrders/>);
  await userEvent.click(await screen.findByRole("button",{name:`Approve pickup for order ${order.order_number}`}));
  expect(await screen.findByText("Request is no longer pending.")).toBeVisible();
  expect(screen.queryByText(/was approved/)).not.toBeInTheDocument();
});

it("shows an empty pickup date for a ready order and keeps its status selector",async()=>{
  mockViewport(1440);
  db.from.mockImplementation(table=>table==="locations"?queryResult([branch]):queryResult([{...order,status:"READY",pickup_date:null,locations:{name:branch.name},pickup_requests:[]}],null,1));
  render(<AdminOrders/>);
  expect(await screen.findByLabelText(`Status for order ${order.order_number}`)).toBeEnabled();
  expect(screen.getByRole("columnheader",{name:"Pickup Date"})).toBeVisible();
  const index=screen.getAllByRole("columnheader").findIndex(header=>header.textContent==="Pickup Date");
  expect(screen.getByRole("row",{name:/#12/}).querySelectorAll("td")[index]).toHaveTextContent("—");
});

it.each([390,1440])("deletes an order from the list without opening it at %spx",async width=>{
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
