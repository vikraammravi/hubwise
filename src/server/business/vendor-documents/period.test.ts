import { beforeEach, expect, it, vi } from "vitest";
import { queryResult } from "@tests/mocks/supabase";
import { purchaseReceipt } from "@tests/mocks/receipts";
import { businessId, workspaceProfile } from "@tests/mocks/workspaces";
import { receiptAccess } from "./access";
import { GET } from "./period";

vi.mock("./access", async original => ({ ...await original<typeof import("./access")>(), receiptAccess: vi.fn() }));
const database = { from: vi.fn() };
const get = (query = "from=2026-11-01&to=2026-11-30") => GET(new Request(`https://app.test/api/receipts/period?${query}`));
beforeEach(() => {
  database.from.mockReset();
  vi.stubEnv("NEXT_PUBLIC_BUSINESS_WORKSPACES_ENABLED", "true");
  vi.mocked(receiptAccess).mockResolvedValue({ db: database, user: { id: workspaceProfile.id }, businessId, locationId: workspaceProfile.location_id } as unknown as Awaited<ReturnType<typeof receiptAccess>>);
});

it("loads only this business and branch's invoices, by invoice date with both days included", async () => {
  const query = queryResult([purchaseReceipt], null, 1);
  database.from.mockReturnValue(query);
  const response = await get();
  expect(await response.json()).toEqual({ rows: [purchaseReceipt] });
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(query.eq).toHaveBeenCalledWith("business_id", businessId);
  expect(query.eq).toHaveBeenCalledWith("location_id", workspaceProfile.location_id);
  expect(query.is).toHaveBeenCalledWith("deleted_at", null);
  expect(query.gte).toHaveBeenCalledWith("details->>date", "2026-11-01");
  expect(query.lte).toHaveBeenCalledWith("details->>date", "2026-11-30");
});

it("keeps loading until every invoice is in, even if the database returns fewer than asked", async () => {
  const first = queryResult([{ id: "1" }, { id: "2" }], null, 3), second = queryResult([{ id: "3" }], null, 3);
  database.from.mockReturnValueOnce(first).mockReturnValueOnce(second);
  expect((await (await get()).json()).rows).toHaveLength(3);
  expect(second.range).toHaveBeenCalledWith(2, 501);
});

it("refuses rather than return a partial list or accept wrong dates", async () => {
  database.from.mockReturnValue(queryResult([{ id: "1" }], null, 2001));
  expect((await (await get()).json()).error).toContain("shorter period");
  database.from.mockReturnValue(queryResult([], null, 3));
  expect((await get()).status).toBe(400);
  database.from.mockReturnValueOnce(queryResult([{ id: "1" }], null, 2)).mockReturnValueOnce(queryResult([{ id: "1" }], null, 2));
  expect((await (await get()).json()).error).toContain("changed while loading");
  database.from.mockReset();
  expect((await get("from=2026-11-30&to=2026-11-01")).status).toBe(400);
  expect(database.from).not.toHaveBeenCalled();
});

it("refuses signed-out users before reading anything", async () => {
  vi.mocked(receiptAccess).mockRejectedValue(new Error("Sign in first."));
  expect((await get()).status).toBe(401);
  expect(database.from).not.toHaveBeenCalled();
});
