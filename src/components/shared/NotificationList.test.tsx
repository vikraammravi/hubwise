import { expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { NotificationList } from "@/components/shared/NotificationList";
import { db, queryResult } from "@tests/mocks/supabase";
import { branch } from "@tests/mocks/fixtures";

const order={id:"order",order_number:12,created_at:new Date().toISOString(),locations:{name:branch.name}};
it("legacy notification component derives pending orders without its own table",async()=>{
  let orderQueries=0;db.from.mockImplementation(table=>queryResult(table==="orders"&&++orderQueries===2?[order]:[]));render(<NotificationList audience="admin"/>);expect(await screen.findByText("New branch order")).toBeVisible();expect(db.from).not.toHaveBeenCalledWith("notifications");
});

it("lists delete requests first, separately from new orders",async()=>{
  const requests=queryResult([{...order,order_number:3,status:"READY",delete_request_status:"PENDING",delete_requested_at:order.created_at}]),submitted=queryResult([order]);
  let orderQueries=0;db.from.mockImplementation(table=>table!=="orders"?queryResult([]):++orderQueries===1?requests:submitted);
  render(<NotificationList audience="admin"/>);
  expect(await screen.findByText(`${branch.name} asked to delete #3`)).toBeVisible();
  expect(screen.getByText("New branch order")).toBeVisible();
  expect(requests.eq).toHaveBeenCalledWith("delete_request_status","PENDING");
});
