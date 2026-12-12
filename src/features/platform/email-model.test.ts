import { expect, it } from "vitest";
import { DOMAIN_STATUS_LABELS, emailQuota } from "./email-model";

const days = [{ day: "2026-11-30", sent: 5, notDelivered: 0 }, { day: "2026-12-01", sent: 3, notDelivered: 1 }, { day: "2026-12-04", sent: 4, notDelivered: 0 }];
const now = new Date("2026-12-04T18:00:00Z");

it("uses what the provider last reported in this period, and resets on the reset day", () => {
  const quota = emailQuota({ monthLimit: 3000, dayLimit: 100, resetDay: 1, now, days, sentTodayUtc: 4, provider: { monthUsed: 120, dayUsed: 9, observedAt: "2026-12-04T17:00:00Z" } });
  expect(quota).toMatchObject({ monthUsed: 120, monthSource: "provider", resetsAt: "2027-01-01T00:00:00.000Z", dayUsed: 9, dayResetsAt: "2026-12-05T00:00:00.000Z" });
});

it("counts this environment's sends when the provider has not reported in this period", () => {
  const quota = emailQuota({ monthLimit: 3000, dayLimit: 100, resetDay: 1, now, days, sentTodayUtc: 4, provider: { monthUsed: 900, dayUsed: 50, observedAt: "2026-11-28T10:00:00Z" } });
  expect(quota).toMatchObject({ monthUsed: 7, monthSource: "this_environment", dayUsed: 4 });
});

it("follows a billing day other than the 1st", () => {
  expect(emailQuota({ monthLimit: 3000, dayLimit: 100, resetDay: 10, now, days, sentTodayUtc: 0, provider: null }))
    .toMatchObject({ resetsAt: "2026-12-10T00:00:00.000Z", monthUsed: 12 });
});

it("names every provider domain status, including partly verified domains", () => {
  for (const status of ["not_started", "pending", "verified", "partially_verified", "partially_failed", "failed", "temporary_failure"]) {
    expect(DOMAIN_STATUS_LABELS[status]).toMatch(/^[A-Z][A-Za-z ]+$/);
  }
});
