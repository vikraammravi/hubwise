"use client";
import { AlertTriangle, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { SCAN_MAX_CREDITS, currentMonth, formatCents, type BusinessBilling } from "../billing-model";
import { SCAN_REASON_LABELS, type BusinessScans } from "../scan-health";
import { lastSeen, monthLabel, scanShare, type BusinessUsage } from "../usage-model";
import { Panel, StatTile } from "./ConsoleUi";

function ScanMeter({ usage, scans, name, now }: { usage: BusinessUsage; scans?: BusinessScans; name: string; now: number }) {
  const scan = usage.aiScan;
  const share = scanShare(scan);
  const state = !scan.enabled ? "off" : share >= 1 ? "used" : share >= 0.8 ? "near" : "ok";
  return <section aria-label={`AI scan use for ${name}`} className="space-y-1.5">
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
  </section>;
}

/** Everything about one business's AI scanning: use, failures, price, charges and use by branch. */
export function ScanBillingPanel({ usage, scans, billing, name, now, onManage }: { usage: BusinessUsage; scans?: BusinessScans; billing?: BusinessBilling; name: string; now: number; onManage?: () => void }) {
  const month = currentMonth(billing);
  const action = onManage && <Button variant="outline" size="sm" onClick={onManage} aria-label={`Set limit and price for ${name}`}><Settings2 className="size-3.5" />Limit and price</Button>;
  return <Panel title="AI scans and charges" description="Only successful scans are charged. Months are calendar months (UTC)." action={action}>
    <div className="space-y-5 p-4 sm:p-5">
      <ScanMeter usage={usage} scans={scans} name={name} now={now} />
      {!billing || !month ? <p className="text-sm text-muted-foreground">Charges could not be loaded right now.</p> : <>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <StatTile label="Charge this month" value={formatCents(month.chargeCents)} hint={`${month.scans} successful ${month.scans === 1 ? "scan" : "scans"}`} />
          <StatTile label="Price per scan" value={formatCents(billing.priceCents)} hint="For new scans" />
          <StatTile label="LlamaIndex credits, at most" value={(usage.aiScan.thisMonth * SCAN_MAX_CREDITS).toLocaleString("en-CA")} hint={`This month, up to ${SCAN_MAX_CREDITS} a scan`} />
        </div>
        <div className="grid gap-5 md:grid-cols-2">
          <table aria-label={`AI scans by branch for ${name}`} className="w-full self-start text-sm">
            <thead className="border-b text-left text-xs text-muted-foreground"><tr><th scope="col" className="py-2 font-medium">Branch</th><th scope="col" className="py-2 text-right font-medium">Used this month</th></tr></thead>
            <tbody className="divide-y">
              {billing.branches.map((branch, index) => <tr key={index}>
                <td className="py-2">{branch.name}</td>
                <td className="py-2 text-right tabular-nums">{branch.used}</td>
              </tr>)}
            </tbody>
          </table>
          <table aria-label={`AI scan charges by month for ${name}`} className="w-full self-start text-sm">
            <thead className="border-b text-left text-xs text-muted-foreground"><tr><th scope="col" className="py-2 font-medium">Month</th><th scope="col" className="py-2 text-right font-medium">Scans</th><th scope="col" className="py-2 text-right font-medium">Charge</th></tr></thead>
            <tbody className="divide-y">
              {[...billing.months].reverse().map(entry => <tr key={entry.month}>
                <td className="py-2">{monthLabel(entry.month)} {entry.month.slice(0, 4)}</td>
                <td className="py-2 text-right tabular-nums">{entry.scans}{entry.unpriced > 0 && <span className="text-xs text-muted-foreground"> ({entry.unpriced} before charges began)</span>}</td>
                <td className="py-2 text-right font-medium tabular-nums">{formatCents(entry.chargeCents)}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">Used includes failed scans that may still have used credits, so it can be higher than charged scans. A new price applies to new scans only.</p>
      </>}
    </div>
  </Panel>;
}
