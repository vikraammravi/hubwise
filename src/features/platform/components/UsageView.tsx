"use client";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Banner } from "@/components/shared/Banner";
import { LoadingState } from "@/components/shared/Spinner";
import type { PlatformBusiness } from "../data";
import { businessHealth } from "../health";
import { SCAN_CREDITS_PER_PAGE, SCAN_MAX_CREDITS, currentMonth, formatCents, type BusinessBilling, type ScannerCredits } from "../billing-model";
import { SCAN_REASON_LABELS, type ScanReport } from "../scan-health";
import { PLATFORM_SCAN_CEILING, SETUP_STEPS, lastSeen, setupProgress, type BusinessUsage } from "../usage-model";
import { StatusPill } from "./BusinessCard";
import { HealthBadge } from "./HealthBadge";
import { ScanIssueBanner } from "./ScanIssueBanner";
import { MonthlyBars } from "./MonthlyBars";
import { BusinessName, Panel, StatTile } from "./ConsoleUi";
import { BusinessScanView } from "./BusinessScanView";
import { useReturnFocus } from "./useViewFocus";

export type UsageReport = { data: { usage: BusinessUsage[]; scans?: ScanReport | null; billing?: BusinessBilling[] | null; credits?: ScannerCredits | null; generatedAt: string } | null; loading: boolean; error: string | null; refresh: (quiet?: boolean) => Promise<unknown> };

/**
 * Platform-wide usage: totals, the AI scan trend and one compact row per business. A business opens its AI
 * scanning (scans per month, charges, limit and price) here, within Usage.
 */
export function UsageView({ businesses, report, canManageScans = false, openId: controlledId, onOpenChange }: {
  businesses: PlatformBusiness[]; report: UsageReport; canManageScans?: boolean;
  /** The business whose AI scanning is open; controlled by the console so other pages can open it here. */
  openId?: string | null; onOpenChange?: (id: string | null) => void;
}) {
  const [ownId, setOwnId] = useState<string | null>(null);
  const openId = controlledId !== undefined ? controlledId : ownId;
  const setOpenId = (id: string | null) => { if (controlledId === undefined) setOwnId(id); onOpenChange?.(id); };
  useReturnFocus(openId);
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
      allocated: rows.reduce((sum, { usage }) => sum + (usage.aiScan.enabled ? usage.aiScan.monthlyLimit : 0), 0),
      chargeCents: rows.reduce((sum, { billing }) => sum + (currentMonth(billing)?.chargeCents ?? 0), 0),
      active7d: rows.reduce((sum, { usage }) => sum + usage.people.active7d, 0),
      activeBusinesses: rows.filter(({ usage }) => usage.lastActivityAt && now - Date.parse(usage.lastActivityAt) < 30 * 86400000).length,
      setUp: rows.filter(({ usage }) => setupProgress(usage).done === SETUP_STEPS.length).length,
      months: [...months].sort(([a], [b]) => a.localeCompare(b)).map(([month, count]) => ({ month, count })),
    };
  }, [rows, now]);

  if (report.loading && !report.data) return <LoadingState label="Loading usage…" />;
  if (report.error && !report.data) return <Banner tone="danger">{report.error}<Button variant="ghost" onClick={() => void report.refresh()}>Retry</Button></Banner>;
  const open = openId ? rows.find(row => row.business.id === openId) : undefined;
  if (open) return <BusinessScanView business={open.business} usage={open.usage} scans={open.scans} billing={open.billing} now={now} canManage={canManageScans}
    onBack={() => setOpenId(null)} onSaved={() => void report.refresh(true)} />;

  return <div className="space-y-6">
    <ScanIssueBanner scans={report.data?.scans} now={now} />
    <section aria-label="Usage summary" className="grid grid-cols-2 gap-3 md:grid-cols-5">
      <StatTile label="AI scans this month" value={totals.scans} hint={`Platform ceiling ${PLATFORM_SCAN_CEILING}`} />
      <StatTile label="AI charges this month" value={report.data?.billing ? formatCents(totals.chargeCents) : "—"} hint={report.data?.billing ? "Successful scans" : "Could not be loaded"} />
      <StatTile label="Member sign-ins this week" value={totals.active7d} hint="Counted per business" />
      <StatTile label="Active businesses" value={`${totals.activeBusinesses}/${rows.length}`} hint="Activity in the last 30 days" />
      <StatTile label="Fully set up" value={`${totals.setUp}/${rows.length}`} hint="All 5 setup steps done" />
    </section>

    <ScannerCreditsPanel credits={report.data?.credits ?? null} allocated={totals.allocated} />

    <Panel title="AI scans across the platform" description={`Last 6 months · ceiling ${PLATFORM_SCAN_CEILING} a month`}>
      <div className="p-4 sm:p-5"><MonthlyBars label="AI scans per month across all businesses" months={totals.months} height={140} /></div>
    </Panel>

    <Panel title="By business" description="Counts, dates and AI charges only. Open a business for its AI scans per month, charges, and scan limit and price.">
      {rows.length ? <table className="w-full table-fixed text-sm">
        <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2 font-medium sm:px-5">Business</th>
            <th scope="col" className="hidden w-28 px-3 py-2 font-medium sm:table-cell">Health</th>
            <th scope="col" className="w-28 px-3 py-2 text-right font-medium">AI scans</th>
            <th scope="col" className="hidden w-32 px-3 py-2 text-right font-medium md:table-cell">Signed in (7 days)</th>
            <th scope="col" className="hidden w-20 px-3 py-2 text-right font-medium md:table-cell">Setup</th>
            <th scope="col" className="hidden w-32 px-4 py-2 text-right font-medium sm:table-cell sm:px-5">Last activity</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map(({ business, usage, scans, billing, health }) => <tr key={business.id}>
            <td className="px-4 py-2.5 sm:px-5" data-opens={business.id}>
              <div className="flex min-w-0 items-center gap-2">
                <BusinessName name={business.name} onOpen={() => setOpenId(business.id)} className="min-w-0 font-medium" />
                <StatusPill status={business.status} />
              </div>
              <p className="mt-0.5 truncate text-xs text-muted-foreground sm:hidden">{health.label} · {lastSeen(usage.lastActivityAt, now).toLowerCase()}</p>
            </td>
            <td className="hidden px-3 py-2.5 sm:table-cell"><HealthBadge health={health} /></td>
            <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-xs">{usage.aiScan.enabled ? `${usage.aiScan.thisMonth} / ${usage.aiScan.monthlyLimit}` : "Off"}
              <span className="block text-xs text-muted-foreground">{billing ? <>{formatCents(currentMonth(billing)?.chargeCents ?? 0)}<span className="sr-only"> charged this month</span></> : "Charge unknown"}</span>
              {!!scans?.failed && <span className="block text-xs font-medium text-red-700">{scans.failed} failed<span className="sr-only">{scans.lastFailureReason ? `, latest: ${SCAN_REASON_LABELS[scans.lastFailureReason]}` : ""}</span></span>}
            </td>
            <td className="hidden px-3 py-2.5 text-right tabular-nums text-xs md:table-cell">{usage.people.active7d}</td>
            <td className="hidden px-3 py-2.5 text-right tabular-nums text-xs md:table-cell">{setupProgress(usage).done}/{SETUP_STEPS.length}</td>
            <td className="hidden whitespace-nowrap px-4 py-2.5 text-right text-xs text-muted-foreground sm:table-cell sm:px-5">{lastSeen(usage.lastActivityAt, now)}</td>
          </tr>)}
        </tbody>
      </table> : <p className="px-6 py-10 text-center text-sm text-muted-foreground">No businesses registered yet.</p>}
    </Panel>
  </div>;
}

const number = (value: number) => value.toLocaleString("en-CA");
/** The LlamaIndex account's credits against what businesses are allowed to scan each month. */
function ScannerCreditsPanel({ credits, allocated }: { credits: ScannerCredits | null; allocated: number }) {
  const allocatedCredits = allocated * SCAN_MAX_CREDITS;
  const over = credits !== null && allocatedCredits > credits.granted;
  return <Panel title="AI scanner credits (LlamaIndex)" description={`Shared by every environment using this LlamaIndex account. A scan reads up to 2 pages at ${SCAN_CREDITS_PER_PAGE} credits a page.`}>
    {credits ? <div className="space-y-3 p-4 sm:p-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Credits left" value={number(credits.remaining)} hint={`of ${number(credits.granted)} this period`} />
        <StatTile label="Scans left, at least" value={number(Math.floor(credits.remaining / SCAN_MAX_CREDITS))} hint={`About ${number(Math.floor(credits.remaining / SCAN_CREDITS_PER_PAGE))} one-page scans`} />
        <StatTile label="Credits reset" value={credits.resetsAt ? new Date(credits.resetsAt).toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "UTC" }) : "—"} hint={credits.plan === "free_v2" ? "Free plan" : credits.plan || "Plan unknown"} />
        <StatTile label="Allowed to businesses" value={`${number(allocated)} scans`} hint={`Up to ${number(allocatedCredits)} credits a month`} />
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="meter" aria-label="LlamaIndex credits left" aria-valuemin={0} aria-valuemax={credits.granted} aria-valuenow={Math.min(credits.remaining, credits.granted)}>
        <div className="h-full rounded-full bg-primary" style={{ width: `${credits.granted ? Math.min(100, credits.remaining / credits.granted * 100) : 0}%` }} />
      </div>
      {over && <p className="text-xs font-medium text-amber-700">Business allowances add up to more credits than the plan gives each month. Scans stop when the credits run out.</p>}
    </div> : <p className="px-5 py-6 text-sm text-muted-foreground">Credits could not be loaded right now. Check the balance in the LlamaIndex dashboard.</p>}
  </Panel>;
}
