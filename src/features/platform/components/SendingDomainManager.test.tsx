import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import type { EmailStatus, SendingDomainState } from "../email-model";
import { SendingDomainManager } from "./SendingDomainManager";

const base: EmailStatus = { configured: true, provider: "resend", sender: "onboarding@resend.dev", senderSource: "setting", domainManagement: true, domain: null, dailyCap: 80, sentToday: 0, week: [] };
const records = [{ record: "DKIM", name: "resend._domainkey", type: "TXT", value: "p=abc", ttl: "Auto", priority: null, status: "not_started" }];
const domain = (status: string): SendingDomainState => ({ name: "aahastore.com", status, records, sender: "notifications@aahastore.com", checkedAt: null });
const SHOP = "11111111-1111-4111-8111-111111111111";

it("adds a business domain and shows the DNS records to copy", async () => {
  const onChange = vi.fn();
  vi.mocked(fetch).mockResolvedValue(Response.json({ email: base, domain: domain("not_started") }));
  render(<SendingDomainManager owner={SHOP} domain={null} domainManagement onChange={onChange} />);
  await userEvent.type(screen.getByLabelText("Domain"), "AahaStore.com");
  await userEvent.click(screen.getByRole("button", { name: "Add domain" }));
  expect(fetch).toHaveBeenCalledWith("/api/platform/email/domain", expect.objectContaining({ method: "POST", body: JSON.stringify({ domain: "aahastore.com", businessId: SHOP }) }));
  expect(await screen.findByText(/Copy the DNS records below/)).toBeVisible();
  expect(onChange).toHaveBeenCalledWith({ email: base, domain: domain("not_started") });
});

it("lists the DNS records with copy buttons and the address emails will come from", () => {
  render(<SendingDomainManager owner={null} domain={domain("pending")} domainManagement onChange={vi.fn()} />);
  expect(screen.getByRole("table", { name: "DNS records to add" })).toHaveTextContent("resend._domainkey");
  expect(screen.getByRole("button", { name: "Copy TXT value for resend._domainkey" })).toBeVisible();
  expect(screen.getByText("Checking DNS")).toBeVisible();
  expect(screen.getByText(/Once verified, emails come from notifications@aahastore.com/)).toBeVisible();
  // No sender to pick and no remove here: removing is done from the Email table.
  expect(screen.queryByLabelText(/Sender address/)).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Remove/ })).not.toBeInTheDocument();
});

it("checks verification", async () => {
  vi.mocked(fetch).mockResolvedValue(Response.json({ email: base, domain: domain("verified") }));
  render(<SendingDomainManager owner={SHOP} domain={domain("pending")} domainManagement onChange={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "Check verification" }));
  expect(fetch).toHaveBeenCalledWith("/api/platform/email/domain/verify", expect.objectContaining({ body: JSON.stringify({ businessId: SHOP }) }));
  expect(await screen.findByText("Domain verified. Emails now come from notifications@aahastore.com.")).toBeVisible();
});

it("explains when the server cannot manage domains", () => {
  render(<SendingDomainManager owner={null} domain={null} domainManagement={false} onChange={vi.fn()} />);
  expect(screen.getByText(/requires an email provider key with full access/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Add domain" })).toBeDisabled();
});

it("lets a verified domain send from a chosen mailbox address", async () => {
  const onChange = vi.fn();
  const chosen = { ...domain("verified"), sender: "orders@aahastore.com" };
  vi.mocked(fetch).mockResolvedValue(Response.json({ email: base, domain: chosen }));
  render(<SendingDomainManager owner={SHOP} domain={domain("verified")} domainManagement onChange={onChange} />);
  const field = screen.getByLabelText("From address");
  expect(field).toHaveValue("notifications");
  await userEvent.clear(field);
  await userEvent.type(field, "orders");
  await userEvent.click(screen.getByRole("button", { name: "Save" }));
  expect(fetch).toHaveBeenCalledWith("/api/platform/email/domain/sender", expect.objectContaining({ method: "POST", body: JSON.stringify({ local: "orders", businessId: SHOP }) }));
  expect(await screen.findByText("Emails now come from orders@aahastore.com.")).toBeVisible();
  expect(onChange).toHaveBeenCalledWith({ email: base, domain: chosen });
});

it("offers a from address only once the domain is verified", () => {
  render(<SendingDomainManager owner={SHOP} domain={domain("partially_verified")} domainManagement onChange={vi.fn()} />);
  expect(screen.queryByLabelText("From address")).not.toBeInTheDocument();
  expect(screen.getByText("Partly verified")).toBeVisible();
});
