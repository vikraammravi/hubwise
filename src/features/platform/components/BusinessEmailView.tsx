"use client";
import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Banner } from "@/components/shared/Banner";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { LoadingState } from "@/components/shared/Spinner";
import { fetchBusinessEmail, removeEmailDomain, type DomainChange, type PlatformBusiness } from "../data";
import type { BusinessEmailCounts, BusinessEmailDetail } from "../email-model";
import { StatusPill } from "./BusinessCard";
import { Panel, StatTile } from "./ConsoleUi";
import { DeliveryIssuesPanel } from "./EmailSettings";
import { applyDomainChange, DailyEmails, lastSent, type EmailReport } from "./EmailView";
import { SendingDomainManager } from "./SendingDomainManager";
import { useHeadingFocus } from "./useViewFocus";

/**
 * One business within Email: what it sent, its delivery issues, and its own sending domain (DNS records,
 * verification, and changing it to another domain). The domain goes with the business when the business is
 * deleted (under Businesses). Without a verified domain of its own, the business uses the Hubwise sender.
 */
export function BusinessEmailView({ business, counts, report, onBack }: { business: PlatformBusiness; counts: BusinessEmailCounts; report: EmailReport; onBack: () => void }) {
  const [state, setState] = useState<{ loading: boolean; error: string | null; detail: BusinessEmailDetail | null }>({ loading: true, error: null, detail: null });
  const [changing, setChanging] = useState(false);
  const heading = useHeadingFocus<HTMLHeadingElement>(business.id);
  useEffect(() => {
    const controller = new AbortController();
    // Read live (records and status) only when this view opens: the provider allows few requests a second.
    fetchBusinessEmail(business.id, controller.signal).then(detail => setState({ loading: false, error: null, detail }),
      error => { if (!controller.signal.aborted) setState({ loading: false, error: error instanceof Error ? error.message : "Unable to load this business's email.", detail: null }); });
    return () => controller.abort();
  }, [business.id]);
  const applied = applyDomainChange(report, business.id);
  const changed = (change: DomainChange) => { setState(current => ({ ...current, detail: current.detail ? { ...current.detail, domain: change.domain } : current.detail })); applied(change); };
  const domain = state.detail?.domain ?? null;
  // Once the detail has loaded, the tiles come from it, so they always match the chart and issues below.
  const days = state.detail?.days;
  const tiles = days?.length ? { sentToday: days[days.length - 1].sent, sent30d: days.reduce((sum, day) => sum + day.sent, 0), notDelivered30d: days.reduce((sum, day) => sum + day.notDelivered, 0) } : counts;
  const fallback = report.data?.sender;

  return <div className="space-y-6">
    <Button variant="ghost" size="sm" onClick={onBack} className="-ml-2"><ArrowLeft className="size-4" />All businesses</Button>
    <div className="flex flex-wrap items-center gap-2">
      <h2 ref={heading} tabIndex={-1} className="text-lg font-semibold tracking-tight outline-none">{business.name}</h2>
      <StatusPill status={business.status} />
    </div>

    <section aria-label={`${business.name} email summary`} className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <StatTile label="Sent today" value={tiles.sentToday} />
      <StatTile label="Sent, last 30 days" value={tiles.sent30d} hint="Invoices and password resets" />
      <StatTile label="Not delivered, last 30 days" value={tiles.notDelivered30d} hint={tiles.notDelivered30d ? "Reasons under Delivery issues" : "No issues"} />
      <StatTile label="Last sent" value={lastSent(counts.lastSentAt)} />
    </section>

    {state.loading ? <LoadingState label="Loading email…" /> : state.error ? <Banner tone="danger">{state.error}</Banner> : <>
      <Panel title="Emails per day" description="Sent per day, last 30 days, Toronto time">
        <div className="p-4 sm:p-5"><DailyEmails days={state.detail?.days} label={`Emails ${business.name} sent per day`} /></div>
      </Panel>
      <DeliveryIssuesPanel week={state.detail?.week} />

      <Panel title="Sending domain" description={domain?.status === "verified" ? `Emails come from ${domain.sender}.`
        : `Emails come from the Hubwise sender${fallback ? ` (${fallback})` : ""} until this business has a verified domain. Add the DNS records where the domain is registered.`}
        action={domain && <Button size="sm" variant="outline" disabled={!report.data?.domainManagement} onClick={() => setChanging(true)}>Change domain</Button>}>
        <div className="p-4 sm:p-5">
          <SendingDomainManager owner={business.id} domain={domain} domainManagement={!!report.data?.domainManagement} onChange={changed} />
        </div>
      </Panel>
    </>}

    <ConfirmDialog open={changing} onOpenChange={setChanging} title={`Change ${domain?.name ?? "the domain"}?`} confirmLabel="Change domain"
      description={`${domain?.name ?? "The current domain"} is ${domain?.createdHere === false ? "unlinked (it stays in the email provider account, since it was there before)" : "removed from the email provider"}, then you add the new domain and its DNS records. Until the new domain is verified, ${business.name} emails use the Hubwise sender.`}
      onConfirm={async () => changed(await removeEmailDomain(business.id))} />

  </div>;
}
