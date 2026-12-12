"use client";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Banner } from "@/components/shared/Banner";
import { LoadingState } from "@/components/shared/Spinner";
import type { DomainChange, PlatformBusiness } from "../data";
import { EMPTY_BUSINESS_EMAIL, type EmailDay, type EmailStatus, type SendingDomainState } from "../email-model";
import { StatusPill } from "./BusinessCard";
import { BusinessName, Panel, StatTile } from "./ConsoleUi";
import { BusinessEmailView } from "./BusinessEmailView";
import { EmailTemplatesView } from "./EmailTemplatesView";
import { DeliveryIssuesPanel, EmailAllowancePanel, EmailSenderBar } from "./EmailSettings";
import { MonthlyBars } from "./MonthlyBars";
import { DomainStatusPill } from "./SendingDomainManager";
import { useReturnFocus } from "./useViewFocus";

export type EmailReport = { data: EmailStatus | null; loading: boolean; error: string | null; refresh: (quiet?: boolean) => Promise<unknown>;
  mutate?: (update: (current: EmailStatus | null) => EmailStatus) => void };

/**
 * Applies a change to the email report without fetching again (the provider allows few requests a second).
 * Unless the change is to Hubwise's own domain, it carries that domain without its DNS records, so the ones
 * already loaded are kept.
 */
export function applyEmailStatus(report: EmailReport, platformChange = false) {
  return (email: EmailStatus) => {
    if (!report.mutate) { void report.refresh(true); return; }
    report.mutate(current => !platformChange && current?.domain && email.domain?.name === current.domain.name ? { ...email, domain: current.domain } : email);
  };
}
export const applyDomainChange = (report: EmailReport, owner: string | null) => (change: DomainChange) => applyEmailStatus(report, owner === null)(change.email);

export const lastSent = (value: string | null) => value ? new Date(value).toLocaleDateString("en-CA", { month: "short", day: "numeric" }) : "Never";
const dayLabel = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString("en-CA", { month: "short", day: "numeric" });
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/** Emails sent per day (30 days), shared by the platform and business views. */
export function DailyEmails({ days, label }: { days: EmailDay[] | null | undefined; label: string }) {
  return days ? <MonthlyBars label={label} months={days.map(day => ({ month: day.day, count: day.sent }))} height={140} labelOf={dayLabel} fullLabelOf={dayLabel} tickEvery={5} unit="Day" />
    : <p className="text-sm text-muted-foreground">Daily counts are unavailable right now.</p>;
}

/**
 * Email across the platform, laid out like Usage: totals, the provider allowance, the daily trend and
 * issues, then one row per business. A business opens its email view here, within Email.
 */
export function EmailView({ status, businesses }: { status: EmailReport; businesses: PlatformBusiness[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [templates, setTemplates] = useState(false);
  useReturnFocus(openId);
  const rows = useMemo(() => {
    const byId = new Map((status.data?.businesses ?? []).map(row => [row.businessId, row]));
    return businesses.map(business => ({ business, email: byId.get(business.id) ?? { businessId: business.id, ...EMPTY_BUSINESS_EMAIL } }));
  }, [businesses, status.data]);

  if (status.loading && !status.data) return <LoadingState label="Loading email status…" />;
  if (status.error && !status.data) return <Banner tone="danger">{status.error}<Button variant="ghost" onClick={() => void status.refresh()}>Retry</Button></Banner>;
  const open = openId ? rows.find(row => row.business.id === openId) : undefined;
  if (templates) return <EmailTemplatesView businesses={businesses} onBack={() => setTemplates(false)} />;
  if (open) return <BusinessEmailView business={open.business} counts={open.email} report={status} onBack={() => setOpenId(null)} />;

  const email = status.data;
  const days = email?.days ?? null;
  const ownDomains = rows.filter(({ email: row }) => row.domain?.status === "verified").length;

  return <div className="space-y-6">
    {email && !email.configured && <Banner tone="warn">Email delivery is not configured for this environment. Password resets use the sign-in provider&apos;s default email, and invoices are available to branches in the app only.</Banner>}
    {email?.sender?.endsWith("@resend.dev") && <Banner tone="info">Emails are sent from the provider&apos;s test address and reach only the provider account&apos;s owner. Verify a sending domain in Sender settings to deliver to everyone.</Banner>}
    {email && <EmailSenderBar email={email} onSaved={applyEmailStatus(status)} onDomainChange={applyDomainChange(status, null)} onTemplates={() => setTemplates(true)} />}

    <section aria-label="Email summary" className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <StatTile label="Sent today" value={email?.sentToday == null ? "—" : `${email.sentToday} / ${email.dailyCap}`} hint="Hubwise daily limit, Toronto time" />
      <StatTile label="Sent, last 30 days" value={days ? sum(days.map(day => day.sent)) : "—"} hint="Password resets and invoices" />
      <StatTile label="Not delivered, last 30 days" value={days ? sum(days.map(day => day.notDelivered)) : "—"} hint={days ? "Reasons under Delivery issues" : "Could not be loaded"} />
      <StatTile label="Own sending domain" value={`${ownDomains}/${rows.length}`} hint="Others use the Hubwise sender" />
    </section>

    <EmailAllowancePanel quota={email?.quota} provider={email?.provider ?? "provider"} />

    <Panel title="Emails across the platform" description="Sent per day, last 30 days, Toronto time">
      <div className="p-4 sm:p-5"><DailyEmails days={days} label="Emails sent per day across the platform" /></div>
    </Panel>

    <DeliveryIssuesPanel week={email?.week} />

    <Panel title="By business" description="Emails in the last 30 days and the domain each business sends from. Open a business for its emails and sending domain.">
      {rows.length ? <table className="w-full table-fixed text-sm">
        <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2 font-medium sm:px-5">Business</th>
            <th scope="col" className="hidden w-60 px-3 py-2 font-medium md:table-cell">Sends from</th>
            <th scope="col" className="w-16 px-3 py-2 text-right font-medium">Today</th>
            <th scope="col" className="w-20 px-3 py-2 text-right font-medium">30 days</th>
            <th scope="col" className="hidden w-28 px-3 py-2 text-right font-medium sm:table-cell">Not delivered</th>
            <th scope="col" className="hidden w-24 px-4 py-2 text-right font-medium sm:px-5 lg:table-cell">Last sent</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map(({ business, email: row }) => <tr key={business.id}>
            <td className="px-4 py-2.5 sm:px-5" data-opens={business.id}>
              <div className="flex min-w-0 items-center gap-2">
                <BusinessName name={business.name} onOpen={() => setOpenId(business.id)} className="min-w-0 font-medium" />
                <StatusPill status={business.status} />
              </div>
              <p className="mt-0.5 truncate text-xs text-muted-foreground md:hidden">{row.domain ? row.domain.name : "Hubwise sender"}</p>
            </td>
            <td className="hidden px-3 py-2.5 md:table-cell"><SendsFrom domain={row.domain} /></td>
            <td className="px-3 py-2.5 text-right tabular-nums text-xs">{row.sentToday}</td>
            <td className="px-3 py-2.5 text-right tabular-nums text-xs">{row.sent30d}</td>
            <td className={`hidden px-3 py-2.5 text-right text-xs tabular-nums sm:table-cell ${row.notDelivered30d ? "font-medium text-red-700" : ""}`}>{row.notDelivered30d}</td>
            <td className="hidden whitespace-nowrap px-4 py-2.5 text-right text-xs text-muted-foreground sm:px-5 lg:table-cell">{lastSent(row.lastSentAt)}</td>
          </tr>)}
        </tbody>
      </table> : <p className="px-6 py-10 text-center text-sm text-muted-foreground">No businesses registered yet.</p>}
    </Panel>

  </div>;
}

function SendsFrom({ domain }: { domain: SendingDomainState | null }) {
  if (!domain) return <span className="text-xs text-muted-foreground">Hubwise sender</span>;
  return <div className="min-w-0">
    <div className="flex min-w-0 items-center gap-2"><span className="truncate font-medium">{domain.name}</span><DomainStatusPill status={domain.status} /></div>
    <span className="block truncate text-xs text-muted-foreground">{domain.status === "verified" ? domain.sender : "Waiting for verification"}</span>
  </div>;
}
