"use client";
import { useMemo, type ReactNode } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, Clock, MailPlus, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/shared/Spinner";
import { cn } from "@/lib/utils";
import { businessEntryPath } from "@/features/workspaces/business-address";
import { invitationStatus, type AttentionItem, type AttentionReason, type PlatformBusiness } from "../data";
import { businessHealth, byHealth } from "../health";
import { StatusPill } from "./BusinessCard";
import { HealthBadge } from "./HealthBadge";
import { ScanIssueBanner } from "./ScanIssueBanner";
import { Panel, StatTile } from "./ConsoleUi";
import type { UsageReport } from "./UsageView";

const ATTENTION: Record<AttentionReason, { title: string; icon: typeof Clock; tone: string }> = {
  interrupted: { title: "Setup was interrupted", icon: AlertTriangle, tone: "text-red-600 bg-red-50" },
  ready: { title: "Admin ready — activate the business", icon: CheckCircle2, tone: "text-emerald-600 bg-emerald-50" },
  expired: { title: "Invitation expired", icon: Clock, tone: "text-amber-600 bg-amber-50" },
  expiring: { title: "Invitation expires within 6 hours", icon: Clock, tone: "text-amber-600 bg-amber-50" },
  "no-admin": { title: "No admin invited yet", icon: UserPlus, tone: "text-indigo-600 bg-indigo-50" },
};

/** Console Overview: counts, business health, onboarding steps waiting on the platform, and recent registrations. */
export function OverviewView({ businesses, report, attention, statusUnknown, attentionAction, onOpen, onViewAll }: {
  businesses: PlatformBusiness[]; report: UsageReport; attention: AttentionItem[]; statusUnknown: boolean;
  attentionAction: (item: AttentionItem) => ReactNode;
  onOpen: (business: PlatformBusiness) => void; onViewAll: () => void;
}) {
  const counts = useMemo(() => {
    const inSetup = businesses.filter(business => business.status === "provisioning");
    return {
      total: businesses.length,
      active: businesses.filter(business => business.status === "active").length,
      inSetup: inSetup.length,
      awaitingAdmin: inSetup.filter(business => !business.owner_assigned).length,
      pendingInvites: statusUnknown ? 0 : businesses.filter(business => invitationStatus(business.invitation) === "pending").length,
    };
  }, [businesses, statusUnknown]);
  const now = report.data ? Date.parse(report.data.generatedAt) : null;
  const health = useMemo(() => now === null ? [] : businesses.map(business => ({
    business, name: business.name, health: businessHealth(business, report.data?.usage.find(entry => entry.businessId === business.id), now, report.data?.scans?.businesses.find(entry => entry.businessId === business.id)),
  })).sort(byHealth), [businesses, report.data, now]);
  const needingCare = health.filter(entry => entry.health.level === "risk" || entry.health.level === "watch");

  return <>
    {now !== null && <ScanIssueBanner scans={report.data?.scans} now={now} />}
    <section aria-label="Business overview" className="grid grid-cols-2 gap-3 md:grid-cols-5">
      <StatTile label="Businesses" value={counts.total} />
      <StatTile label="Active" value={counts.active} />
      <StatTile label="In setup" value={counts.inSetup} />
      <StatTile label="Awaiting admin" value={counts.awaitingAdmin} />
      <StatTile label="Pending invites" value={counts.pendingInvites} />
    </section>

    <Panel title="Business health" description="Activity, sign-ins, setup and AI scan use. Open a business for details."
      action={<div className="flex flex-wrap gap-1.5 text-xs">{(["risk", "watch", "good"] as const).map(level => {
        const count = health.filter(entry => entry.health.level === level).length;
        return <span key={level} className="rounded-full bg-muted px-2 py-0.5 font-medium">{count} {level === "risk" ? "at risk" : level === "watch" ? "to watch" : "healthy"}</span>;
      })}</div>}>
      {report.loading && !report.data ? <LoadingState label="Checking business health…" />
        : report.error && !report.data ? <p className="px-5 py-6 text-sm text-muted-foreground">{report.error}</p>
        : needingCare.length ? <ul className="divide-y">
          {needingCare.slice(0, 6).map(({ business, health: state }) => <li key={business.id}>
            <button type="button" onClick={() => onOpen(business)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none sm:px-5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{business.name}</p>
                <p className="truncate text-xs text-muted-foreground">{state.reasons[0]}</p>
              </div>
              <HealthBadge health={state} />
              <ArrowRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            </button>
          </li>)}
        </ul> : <div className="flex flex-col items-center gap-2 px-6 py-8 text-center">
          <CheckCircle2 className="size-6 text-emerald-500" aria-hidden />
          <p className="text-sm font-medium">Every business looks healthy</p>
        </div>}
    </Panel>

    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <Panel title="Needs attention" description="Next onboarding steps, most urgent first.">
        {attention.length ? <ul className="divide-y">
          {attention.map(item => {
            const meta = ATTENTION[item.reason];
            return <li key={`${item.business.id}-${item.reason}`} className="flex items-center gap-3 px-4 py-3 sm:px-5">
              <span aria-hidden className={cn("grid size-8 shrink-0 place-items-center rounded-lg", meta.tone)}><meta.icon className="size-4" /></span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{item.business.name}</p>
                <p className="truncate text-xs text-muted-foreground">{meta.title}</p>
              </div>
              {attentionAction(item)}
            </li>;
          })}
        </ul> : <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
          <CheckCircle2 className="size-6 text-emerald-500" aria-hidden />
          <p className="text-sm font-medium">All caught up</p>
          <p className="text-xs text-muted-foreground">No business is waiting on a platform action.</p>
        </div>}
      </Panel>
      <Panel title="Recently added" action={<Button variant="ghost" size="sm" onClick={onViewAll}>View all<ArrowRight className="size-3.5" /></Button>}>
        {businesses.length ? <ul className="divide-y">
          {[...businesses].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 5).map(business => <li key={business.id} className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
            <div className="min-w-0"><p className="truncate text-sm font-medium">{business.name}</p><p className="truncate font-mono text-xs text-muted-foreground">{businessEntryPath(business.slug) ?? `/${business.slug}`}</p></div>
            <StatusPill status={business.status} />
          </li>)}
        </ul> : <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
          <MailPlus className="size-6 text-muted-foreground" aria-hidden />
          <p className="text-sm text-muted-foreground">No businesses registered yet.</p>
          <Button size="sm" variant="outline" onClick={onViewAll}>Go to Businesses<ArrowRight className="size-3.5" /></Button>
        </div>}
      </Panel>
    </div>
  </>;
}
