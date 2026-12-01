"use client";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Banner } from "@/components/shared/Banner";
import { LoadingState } from "@/components/shared/Spinner";
import type { PlatformBusiness } from "../data";
import { businessHealth } from "../health";
import { currentMonth, formatCents, type BusinessBilling } from "../billing-model";
import { SCAN_REASON_LABELS, type ScanReport } from "../scan-health";
import { PLATFORM_SCAN_CEILING, SETUP_STEPS, lastSeen, setupProgress, type BusinessUsage } from "../usage-model";
import { StatusPill } from "./BusinessCard";
import { HealthBadge } from "./HealthBadge";
import { ScanIssueBanner } from "./ScanIssueBanner";
import { MonthlyBars } from "./MonthlyBars";
import { BusinessName, Panel, StatTile } from "./ConsoleUi";

export type UsageReport = { data: { usage: BusinessUsage[]; scans?: ScanReport | null; billing?: BusinessBilling[] | null; generatedAt: string } | null; loading: boolean; error: string | null; refresh: (quiet?: boolean) => Promise<unknown> };

/**
 * Platform-wide usage: totals, the AI scan trend and one compact row per business. Each business's
 * full detail (setup checklist, AI scanning controls, feature use) lives on its own page.
 */
export function UsageView({ businesses, report, onOpen }: { businesses: PlatformBusiness[]; report: UsageReport; onOpen: (business: PlatformBusiness) => void }) {
  const now = report.data ? Date.parse(report.data.generatedAt) : 0;
  const rows = useMemo(() => {
    const byId = new Map((report.data?.usage ?? []).map(usage => [usage.businessId, usage]));
    const scansById = new Map((report.data?.scans?.businesses ?? []).map(scans => [scans.businessId, scans]));
    const billingById = new Map((report.data?.billing ?? []).map(billing => [billing.businessId, billing]));
    return businesses.flatMap(business => { const usage = byId.get(business.id); const scans = scansById.get(business.id); const billing = billingById.get(business.id);
      return usage ? [{ business, usage, scans, billing, health: businessHealth(business, usage, now, scans) }] : []; });
  }, [businesses, report.data, now]);
  const totals = useMemo(() => {
    const months = new Map<string, number>();
    for (const { usage } of rows) for (const entry of usage.aiScan.months) months.set(entry.month, (months.get(entry.month) ?? 0) + entry.count);
    return {
      scans: rows.reduce((sum, { usage }) => sum + usage.aiScan.thisMonth, 0),
      chargeCents: rows.reduce((sum, { billing }) => sum + (currentMonth(billing)?.chargeCents ?? 0), 0),
      active7d: rows.reduce((sum, { usage }) => sum + usage.people.active7d, 0),
      activeBusinesses: rows.filter(({ usage }) => usage.lastActivityAt && now - Date.parse(usage.lastActivityAt) < 30 * 86400000).length,
      setUp: rows.filter(({ usage }) => setupProgress(usage).done === SETUP_STEPS.length).length,
      months: [...months].sort(([a], [b]) => a.localeCompare(b)).map(([month, count]) => ({ month, count })),
    };
  }, [rows, now]);

  if (report.loading && !report.data) return <LoadingState label="Loading usage…" />;
  if (report.error && !report.data) return <Banner tone="danger">{report.error}<Button variant="ghost" onClick={() => void report.refresh()}>Retry</Button></Banner>;

  return <div className="space-y-6">
    <ScanIssueBanner scans={report.data?.scans} now={now} />
    <section aria-label="Usage summary" className="grid grid-cols-2 gap-3 md:grid-cols-5">
      <StatTile label="AI scans this month" value={totals.scans} hint={`Platform ceiling ${PLATFORM_SCAN_CEILING}`} />
      <StatTile label="AI charges this month" value={report.data?.billing ? formatCents(totals.chargeCents) : "—"} hint={report.data?.billing ? "Successful scans" : "Could not be loaded"} />
      <StatTile label="Member sign-ins this week" value={totals.active7d} hint="Counted per business" />
      <StatTile label="Active businesses" value={`${totals.activeBusinesses}/${rows.length}`} hint="Activity in the last 30 days" />
      <StatTile label="Fully set up" value={`${totals.setUp}/${rows.length}`} hint="All 5 setup steps done" />
    </section>

    <Panel title="AI scans across the platform" description={`Last 6 months · ceiling ${PLATFORM_SCAN_CEILING} a month`}>
      <div className="p-4 sm:p-5"><MonthlyBars label="AI scans per month across all businesses" months={totals.months} height={140} /></div>
    </Panel>

    <Panel title="By business" description="Counts, dates and AI charges only. Open a business for its setup, scan limit and price, and feature use.">
      {rows.length ? <table className="w-full table-fixed text-sm">
        <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2 font-medium sm:px-5">Business</th>
            <th scope="col" className="hidden w-28 px-3 py-2 font-medium sm:table-cell">Health</th>
            <th scope="col" className="w-28 px-3 py-2 text-right font-medium">AI scans</th>
            <th scope="col" className="hidden w-28 px-3 py-2 text-right font-medium sm:table-cell">AI charge</th>
            <th scope="col" className="hidden w-32 px-3 py-2 text-right font-medium md:table-cell">Signed in (7 days)</th>
            <th scope="col" className="hidden w-20 px-3 py-2 text-right font-medium md:table-cell">Setup</th>
            <th scope="col" className="hidden w-32 px-4 py-2 text-right font-medium sm:table-cell sm:px-5">Last activity</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map(({ business, usage, scans, billing, health }) => <tr key={business.id}>
            <td className="px-4 py-3 sm:px-5">
              <div className="flex min-w-0 items-center gap-2">
                <BusinessName name={business.name} onOpen={() => onOpen(business)} className="min-w-0 font-medium" />
                <StatusPill status={business.status} />
              </div>
              <p className="mt-0.5 truncate text-xs text-muted-foreground sm:hidden">{health.label} · {billing ? `${formatCents(currentMonth(billing)?.chargeCents ?? 0)} AI · ` : ""}{lastSeen(usage.lastActivityAt, now).toLowerCase()}</p>
            </td>
            <td className="hidden px-3 py-3 sm:table-cell"><HealthBadge health={health} /></td>
            <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">{usage.aiScan.enabled ? `${usage.aiScan.thisMonth} / ${usage.aiScan.monthlyLimit}` : "Off"}
              {!!scans?.failed && <span className="block text-xs font-medium text-red-700">{scans.failed} failed<span className="sr-only">{scans.lastFailureReason ? `, latest: ${SCAN_REASON_LABELS[scans.lastFailureReason]}` : ""}</span></span>}
            </td>
            <td className="hidden whitespace-nowrap px-3 py-3 text-right tabular-nums sm:table-cell">{billing ? formatCents(currentMonth(billing)?.chargeCents ?? 0) : "—"}</td>
            <td className="hidden px-3 py-3 text-right tabular-nums md:table-cell">{usage.people.active7d}</td>
            <td className="hidden px-3 py-3 text-right tabular-nums md:table-cell">{setupProgress(usage).done}/{SETUP_STEPS.length}</td>
            <td className="hidden whitespace-nowrap px-4 py-3 text-right text-xs text-muted-foreground sm:table-cell sm:px-5">{lastSeen(usage.lastActivityAt, now)}</td>
          </tr>)}
        </tbody>
      </table> : <p className="px-6 py-10 text-center text-sm text-muted-foreground">No businesses registered yet.</p>}
    </Panel>
  </div>;
}
