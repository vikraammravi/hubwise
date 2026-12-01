"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Banner } from "@/components/shared/Banner";
import { LoadingState } from "@/components/shared/Spinner";
import { useAsyncData } from "@/lib/useAsyncData";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { businessEntryPath } from "@/features/workspaces/business-address";
import { fetchBusinessActivity, type PlatformBusiness } from "../data";
import { describeActivity, visibleActivity } from "../activity";
import { businessHealth } from "../health";
import { lastSeen } from "../usage-model";
import { BusinessCard, StatusPill, type BusinessActions } from "./BusinessCard";
import { HealthBadge } from "./HealthBadge";
import type { UsageReport } from "./UsageView";
import { BusinessUsageCard } from "./BusinessUsageCard";
import { Panel } from "./ConsoleUi";
import { ScanIssueBanner } from "./ScanIssueBanner";
import { ScanBillingPanel } from "./ScanBillingPanel";
import { AiScanDialog, type AiScanTarget } from "./AiScanDialog";


function ActivityTimeline({ businessId, now }: { businessId: string; now: number }) {
  const load = useCallback((signal: AbortSignal) => fetchBusinessActivity(businessId, signal), [businessId]);
  const activity = useAsyncData(load);
  if (activity.loading && !activity.data) return <LoadingState label="Loading activity…" />;
  if (activity.error && !activity.data) return <div className="p-4"><Banner tone="danger">{activity.error}<Button variant="ghost" onClick={() => void activity.refresh()}>Retry</Button></Banner></div>;
  const lines = visibleActivity(activity.data ?? []).map(describeActivity);
  if (!lines.length) return <p className="px-5 py-8 text-center text-sm text-muted-foreground">No recorded changes yet.</p>;
  return <ol className="divide-y">
    {lines.map((line, index) => <li key={`${line.at}-${index}`} className="flex gap-3 px-4 py-3 sm:px-5">
      <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", line.tone === "good" ? "bg-emerald-500" : line.tone === "warn" ? "bg-amber-500" : "bg-muted-foreground/40")} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{line.title}{line.detail && <span className="font-normal text-muted-foreground"> · {line.detail}</span>}</p>
        <p className="text-xs text-muted-foreground">
          <time dateTime={line.at} title={formatDateTime(line.at)}>{lastSeen(line.at, now)}</time>
          {line.actor ? ` · by ${line.actor}` : " · by the system"}
        </p>
      </div>
    </li>)}
  </ol>;
}

/** Everything about one business on one page: health, setup and actions, usage, and its activity. */
export function BusinessDetail({ business, report, actions, onBack, canManageScans }: {
  business: PlatformBusiness; report: UsageReport; actions: BusinessActions; onBack: () => void; canManageScans: boolean;
}) {
  const [managing, setManaging] = useState<AiScanTarget | null>(null);
  const [notice, setNotice] = useState("");
  // The report's time keeps every figure consistent; without it, the time this page opened.
  const [openedAt] = useState(() => Date.now());
  const now = report.data ? Date.parse(report.data.generatedAt) : openedAt;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, [business.id]);
  const usage = report.data?.usage.find(entry => entry.businessId === business.id);
  const scans = report.data?.scans?.businesses.find(entry => entry.businessId === business.id);
  const billing = report.data?.billing?.find(entry => entry.businessId === business.id);
  const health = businessHealth(business, usage, now, scans);
  // Without the current price only the switch and limit can be changed; the price is kept.
  const manage = canManageScans && business.status !== "provisioning" && usage
    ? () => setManaging({ businessId: business.id, name: business.name, scan: usage.aiScan, priceCents: billing?.priceCents }) : undefined;
  const address = businessEntryPath(business.slug) ?? `/${business.slug}`;

  return <div className="space-y-6">
    <Button variant="ghost" size="sm" onClick={onBack} className="-ml-2"><ArrowLeft className="size-4" />All businesses</Button>
    {notice && <Banner tone="success">{notice}</Banner>}

    <section aria-label="Business summary" className="rounded-xl border bg-card p-4 shadow-xs sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 ref={heading} tabIndex={-1} className="truncate text-lg font-semibold tracking-tight outline-none">{business.name}</h2>
            <StatusPill status={business.status} />
            <HealthBadge health={health} />
          </div>
          <p className="mt-0.5 font-mono text-xs text-muted-foreground">{address} · registered {formatDateTime(business.created_at)}</p>
        </div>
        {usage && <p className="text-xs text-muted-foreground">Last activity {lastSeen(usage.lastActivityAt, now).toLowerCase()}</p>}
      </div>
      <ul aria-label="Health reasons" className="mt-3 flex flex-wrap gap-2">
        {health.reasons.map(reason => <li key={reason} className="rounded-md bg-muted px-2 py-1 text-xs">{reason}</li>)}
      </ul>
    </section>

    {report.data && !report.data.scans && <ScanIssueBanner scans={null} now={now} />}
    <Panel title="Setup and actions" description="Admin, activation, branding and access.">
      <ul><BusinessCard business={business} actions={{ ...actions, onOpen: undefined }} /></ul>
    </Panel>

    <Panel title="Usage" description="Counts and dates only. No sales amounts or customer records leave a business.">
      {report.loading && !report.data ? <LoadingState label="Loading usage…" />
        : usage ? <BusinessUsageCard business={business} usage={usage} scans={scans} now={now} onManage={manage} />
        : <p className="px-5 py-8 text-center text-sm text-muted-foreground">{report.error ?? "No usage recorded yet."}</p>}
    </Panel>

    {usage && business.status !== "provisioning" && <ScanBillingPanel billing={billing} scan={usage.aiScan} name={business.name} onManage={manage} />}

    <Panel title="Activity" description="Who changed what, newest first.">
      <div className="flex items-center gap-2 border-b px-4 py-2 text-xs text-muted-foreground sm:px-5"><History aria-hidden className="size-3.5" />Registration, admin, access, branding, invoice details and AI scanning changes</div>
      <ActivityTimeline key={business.id} businessId={business.id} now={now} />
    </Panel>

    <AiScanDialog target={managing} onClose={() => setManaging(null)}
      onSaved={() => { setManaging(null); setNotice(`AI scanning updated for ${business.name}.`); void report.refresh(true); }} />
  </div>;
}
