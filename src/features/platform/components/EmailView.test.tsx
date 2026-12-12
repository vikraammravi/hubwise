import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import type { PlatformBusiness } from "../data";
import type { EmailStatus } from "../email-model";
import { EmailView } from "./EmailView";

const SHOP = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const business = (id: string, name: string) => ({ id, name, slug: name.toLowerCase(), status: "active", isolation_ready: true, owner_assigned: true, created_at: "2026-11-01T00:00:00Z" }) as PlatformBusiness;
const days = Array.from({ length: 30 }, (_, index) => ({ day: `2026-11-${String(index + 1).padStart(2, "0")}`, sent: index === 29 ? 12 : 1, notDelivered: index === 28 ? 2 : 0 }));
const records = [{ record: "DKIM", name: "resend._domainkey", type: "TXT", value: "p=abc", ttl: null, priority: null, status: "pending" }];
// The business's own days: 2 today and 9 in 30 days, 1 not delivered (the tiles come from these once loaded).
const shopDays = days.map((day, index) => ({ ...day, sent: index === 29 ? 2 : index < 7 ? 1 : 0, notDelivered: index === 28 ? 1 : 0 }));
const email: EmailStatus = { configured: true, provider: "resend", sender: "onboarding@resend.dev", senderSource: "setting", domainManagement: true, dailyCap: 80, sentToday: 12, replyTo: "owner@example.com",
  domain: { name: "hubwise.example", status: "pending", records, sender: "notifications@hubwise.example", checkedAt: null, createdHere: true },
  week: [{ kind: "password_reset", status: "failed", reason: "service_error", count: 2, latest: "2026-12-04T14:00:00Z" }], days,
  quota: { monthLimit: 3000, monthUsed: 120, monthSource: "provider", resetsAt: "2027-01-01T00:00:00.000Z", dayLimit: 100, dayUsed: 7, dayResetsAt: "2026-12-05T00:00:00.000Z", observedAt: "2026-12-04T15:00:00Z" },
  platform: { businessId: "platform", sentToday: 1, sent30d: 4, notDelivered30d: 0, lastSentAt: null },
  businesses: [{ businessId: SHOP, sentToday: 2, sent30d: 9, notDelivered30d: 1, lastSentAt: "2026-12-04T15:00:00Z", domain: { name: "aahastore.com", status: "verified", records: null, sender: "notifications@aahastore.com", checkedAt: null } }] };
const report = (mutate = vi.fn()) => ({ data: email, loading: false, error: null, refresh: vi.fn(async () => undefined), mutate });

it("lays email out like Usage: totals, the allowance, the daily trend, issues, then each business", () => {
  render(<EmailView status={report()} businesses={[business(SHOP, "Shop"), business(OTHER, "Other")]} />);
  expect(screen.getByRole("region", { name: "Sender" })).toHaveTextContent(/Active.*From.*onboarding@resend\.dev.*Replies to.*owner@example\.com/);
  const summary = screen.getByRole("region", { name: "Email summary" });
  expect(summary).toHaveTextContent("12 / 80");
  expect(summary).toHaveTextContent("41");
  expect(summary).toHaveTextContent("1/2");
  const allowance = screen.getByRole("region", { name: "Email allowance (Resend)" });
  expect(allowance).toHaveTextContent(/Emails left2,880of 3,000 this period/);
  expect(allowance).toHaveTextContent(/ResetsJan 1/);
  expect(allowance).toHaveTextContent(/Left today93of 100/);
  expect(screen.getByRole("region", { name: "Emails across the platform" })).toHaveTextContent("Nov 30");
  expect(screen.getByRole("region", { name: "Delivery issues" })).toHaveTextContent(/Password reset.*Email service unavailable/);
  const rows = within(screen.getByRole("region", { name: "By business" })).getAllByRole("row");
  expect(rows).toHaveLength(3);
  expect(rows[1]).toHaveTextContent(/Shop.*notifications@aahastore\.com.*9/);
  expect(rows[2]).toHaveTextContent(/Other.*Hubwise sender/);
  // DNS records and settings stay out of the overview.
  expect(screen.queryByRole("table", { name: "DNS records to add" })).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Reply-to address")).not.toBeInTheDocument();
});

it("opens a business's email within Email, with its sending domain, and goes back", async () => {
  vi.mocked(fetch).mockResolvedValue(Response.json({ detail: { days: shopDays, week: [{ kind: "invoice_sent", status: "failed", reason: "rejected", count: 1, latest: "2026-12-04T15:00:00Z" }],
    domain: { name: "aahastore.com", status: "pending", records, sender: "notifications@aahastore.com", checkedAt: null } } }));
  render(<EmailView status={report()} businesses={[business(SHOP, "Shop")]} />);
  await userEvent.click(screen.getByRole("button", { name: "Shop" }));
  expect(fetch).toHaveBeenCalledWith(`/api/platform/email/business?business=${SHOP}`, expect.anything());
  expect(screen.getByRole("heading", { name: "Shop" })).toBeVisible();
  expect(await screen.findByRole("table", { name: "DNS records to add" })).toHaveTextContent("resend._domainkey");
  expect(screen.getByRole("region", { name: "Shop email summary" })).toHaveTextContent(/Sent today2.*last 30 days9.*Not delivered, last 30 days1/);
  expect(screen.getByRole("heading", { name: "Shop" })).toHaveFocus();
  expect(screen.getByRole("region", { name: "Delivery issues" })).toHaveTextContent(/Invoice to branch.*Address or content rejected/);
  expect(screen.getByRole("button", { name: "Check verification" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "All businesses" }));
  expect(screen.getByRole("region", { name: "By business" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Shop" })).toHaveFocus();
});

it("has no delete in Email: a business's domain is changed from its view", async () => {
  const mutate = vi.fn();
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ detail: { days, week: [], domain: { name: "aahastore.com", status: "verified", records, sender: "notifications@aahastore.com", checkedAt: null, createdHere: true } } }))
    .mockResolvedValueOnce(Response.json({ email: { ...email, businesses: [] }, domain: null }));
  render(<EmailView status={report(mutate)} businesses={[business(SHOP, "Shop")]} />);
  expect(screen.queryByRole("button", { name: /Remove|Delete/ })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Shop" }));
  await userEvent.click(await screen.findByRole("button", { name: "Change domain" }));
  expect(screen.getByText(/then you add the new domain/)).toBeVisible();
  await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Change domain" }));
  expect(fetch).toHaveBeenLastCalledWith("/api/platform/email/domain", expect.objectContaining({ method: "DELETE", body: JSON.stringify({ businessId: SHOP }) }));
  expect(await screen.findByLabelText("Domain")).toBeVisible();
  expect(mutate).toHaveBeenCalledTimes(1);
});

it("keeps the reply-to address and the Hubwise domain in Sender settings", async () => {
  const mutate = vi.fn();
  vi.mocked(fetch).mockResolvedValue(Response.json({ email: { ...email, replyTo: "new@example.com" } }));
  render(<EmailView status={report(mutate)} businesses={[]} />);
  await userEvent.click(screen.getByRole("button", { name: "Sender settings" }));
  const settings = await screen.findByRole("dialog", { name: "Sender settings" });
  expect(within(settings).getByRole("region", { name: "Hubwise sending domain" })).toHaveTextContent("hubwise.example");
  expect(within(settings).getByRole("table", { name: "DNS records to add" })).toBeVisible();
  const input = within(settings).getByLabelText("Reply-to address");
  expect(input).toHaveValue("owner@example.com");
  await userEvent.clear(input);
  await userEvent.type(input, "New@Example.com");
  await userEvent.click(within(settings).getByRole("button", { name: "Save" }));
  expect(fetch).toHaveBeenCalledWith("/api/platform/email/settings", expect.objectContaining({ body: JSON.stringify({ replyTo: "new@example.com" }) }));
  expect(await within(settings).findByText("Replies now go to new@example.com.")).toBeVisible();
  expect(mutate).toHaveBeenCalled();
});
