import { expect,it } from "vitest";
import { addDays,addMonths,businessDateKey,businessDayStart,monthWeeks } from "./date-range";

it("uses Toronto midnight and an exclusive next-day boundary across DST",()=>{
  expect(businessDayStart("2026-10-24")).toBe("2026-10-24T04:00:00.000Z");
  expect(businessDayStart("2026-03-08")).toBe("2026-03-08T05:00:00.000Z");
  expect(businessDayStart("2026-03-08",true)).toBe("2026-03-09T04:00:00.000Z");
  expect(businessDayStart("2026-11-01")).toBe("2026-11-01T04:00:00.000Z");
  expect(businessDayStart("2026-11-01",true)).toBe("2026-11-02T05:00:00.000Z");
});

it("keeps the saved booking date in the Toronto business time zone",()=>{
  expect(businessDateKey("2026-10-24T02:00:00Z")).toBe("2026-10-23");
});

it("rejects malformed and impossible calendar dates",()=>{
  for(const value of ["","invalid","2026-02-30","10/24/2026"])expect(()=>businessDayStart(value)).toThrow("Choose a valid date");
});

it("moves calendar dates across months, years and short months",()=>{
  expect(addDays("2026-12-31",1)).toBe("2027-01-01");
  expect(addDays("2028-03-01",-1)).toBe("2028-02-29");
  expect(addMonths("2026-01-31",1)).toBe("2026-02-28");
  expect(addMonths("2026-01-15",-1)).toBe("2025-12-15");
});

it("lays a month out in weeks from Sunday to Saturday",()=>{
  const weeks=monthWeeks("2026-10-24");
  expect(weeks[0]).toEqual([null,null,null,null,"2026-10-01","2026-10-02","2026-10-03"]);
  expect(weeks.flat().filter(Boolean)).toHaveLength(31);
  expect(monthWeeks("2026-02-10")).toHaveLength(4);
});
