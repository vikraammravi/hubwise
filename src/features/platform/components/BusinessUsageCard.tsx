"use client";
import { AlertTriangle, CheckCircle2, Circle, ScanLine, Settings2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { PlatformBusiness } from "../data";
import { SCAN_REASON_LABELS, type BusinessScans } from "../scan-health";
import { FEATURE_LABELS, SETUP_LABELS, SETUP_STEPS, USAGE_FEATURES, lastSeen, scanShare, setupProgress, type BusinessUsage } from "../usage-model";
import { MonthlyBars } from "./MonthlyBars";

function ScanMeter({ usage, scans, name, now }: { usage: BusinessUsage; scans?: BusinessScans; name: string; now: number }) {
  const scan = usage.aiScan;
  const share = scanShare(scan);
  const state = !scan.enabled ? "off" : share >= 1 ? "used" : share >= 0.8 ? "near" : "ok";
  return <div className="space-y-1.5">
    <div className="flex items-baseline justify-between gap-2 text-sm">
      <span><span className="font-semibold tabular-nums">{scan.thisMonth}</span><span className="text-muted-foreground"> of {scan.monthlyLimit} this month</span></span>
      {state === "off" && <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">Off</span>}
      {state === "used" && <span className="flex items-center gap-1 text-[11px] font-medium text-red-700"><AlertTriangle className="size-3" aria-hidden />Allowance used</span>}
      {state === "near" && <span className="flex items-center gap-1 text-[11px] font-medium text-amber-700"><AlertTriangle className="size-3" aria-hidden />Near allowance</span>}
    </div>
    <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="meter" aria-label={`AI scans used this month by ${name}`} aria-valuemin={0} aria-valuemax={scan.monthlyLimit} aria-valuenow={Math.min(scan.thisMonth, scan.monthlyLimit)}>
      <div className={cn("h-full rounded-full", state === "used" ? "bg-red-600" : state === "near" ? "bg-amber-500" : state === "off" ? "bg-muted-foreground/40" : "bg-primary")} style={{ width: `${share * 100}%` }} />
    </div>
    <p className="text-xs text-muted-foreground">{scan.lastScanAt ? <>Receipts read {scans?.succeeded ?? scan.succeeded} · failed {scans?.failed ?? scan.failed} · last scan {lastSeen(scan.lastScanAt, now).toLowerCase()}</> : "No scans yet"}</p>
    {!!scans?.failed && scans.lastFailureReason && <p className="text-xs text-red-700">Latest failure {lastSeen(scans.lastFailureAt, now).toLowerCase()}: {SCAN_REASON_LABELS[scans.lastFailureReason]}{scans.refunded > 0 ? ` · ${scans.refunded} given back to the allowance` : ""}</p>}
  </div>;
}

/** One business's usage on its console page: setup, AI scanning (with Manage) and feature use. */
export function BusinessUsageCard({ business, usage, scans, now, onManage }: { business: Pick<PlatformBusiness, "name">; usage: BusinessUsage; scans?: BusinessScans; now: number; onManage?: () => void }) {
  const progress = setupProgress(usage);
  return <div className="px-4 py-4 sm:px-5">
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      <section aria-label={`Setup for ${business.name}`} className="space-y-2 rounded-lg border p-3">
        <div className="flex items-center justify-between text-xs font-medium"><span>Setup</span><span className="tabular-nums text-muted-foreground">{progress.done}/{progress.total}</span></div>
        <div className="flex gap-1" aria-hidden>{SETUP_STEPS.map(step => <span key={step} className={cn("h-1.5 flex-1 rounded-full", usage.setup[step] ? "bg-primary" : "bg-muted")} />)}</div>
        <ul className="space-y-1">
          {SETUP_STEPS.map(step => <li key={step} className={cn("flex items-center gap-2 text-xs", usage.setup[step] ? "text-foreground" : "text-muted-foreground")}>
            {usage.setup[step] ? <CheckCircle2 className="size-3.5 text-emerald-600" aria-hidden /> : <Circle className="size-3.5" aria-hidden />}
            {SETUP_LABELS[step]}<span className="sr-only">{usage.setup[step] ? ": done" : ": not yet"}</span>
          </li>)}
        </ul>
        <p className="flex items-center gap-1.5 pt-1 text-xs text-muted-foreground"><Users className="size-3.5" aria-hidden />{usage.people.members} people · {usage.people.active7d} signed in this week · {usage.branches} {usage.branches === 1 ? "branch" : "branches"}</p>
      </section>

      <section aria-label={`AI scanning for ${business.name}`} className="space-y-3 rounded-lg border p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-medium"><ScanLine className="size-3.5" aria-hidden />AI scanning</span>
          {onManage && <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={onManage} aria-label={`Manage AI scanning for ${business.name}`}><Settings2 className="size-3.5" />Manage</Button>}
        </div>
        <ScanMeter usage={usage} scans={scans} name={business.name} now={now} />
        <MonthlyBars label={`AI scans per month for ${business.name}`} months={usage.aiScan.months} height={56} />
      </section>

      <section aria-label={`Feature usage for ${business.name}`} className="rounded-lg border p-3 md:col-span-2 xl:col-span-1">
        <div className="mb-2 flex items-center justify-between text-xs font-medium"><span>Features</span><span className="text-muted-foreground">Last 30 days</span></div>
        <ul className="divide-y text-xs">
          {USAGE_FEATURES.map(key => {
            const feature = usage.features[key];
            const used = feature.total > 0;
            return <li key={key} className="flex items-center justify-between gap-2 py-1.5">
              <span className={cn("flex items-center gap-1.5", !used && "text-muted-foreground")}>
                <span aria-hidden className={cn("size-1.5 rounded-full", feature.recent > 0 ? "bg-emerald-500" : used ? "bg-amber-400" : "bg-muted-foreground/30")} />
                {FEATURE_LABELS[key]}
              </span>
              <span className="text-right text-muted-foreground">{used
                ? <><span className="font-medium tabular-nums text-foreground">{feature.recent}</span> · {lastSeen(feature.lastAt, now).toLowerCase()}</>
                : "Not used yet"}</span>
            </li>;
          })}
        </ul>
      </section>
    </div>
  </div>;
}
