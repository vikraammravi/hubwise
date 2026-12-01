"use client";
import { Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AZURE_MAX_CENTS_PER_SCAN, currentMonth, formatCents, type BusinessBilling } from "../billing-model";
import { monthLabel, type AiScanUsage } from "../usage-model";
import { Panel, StatTile } from "./ConsoleUi";

/** One business's AI scans by branch and what they are charged. */
export function ScanBillingPanel({ billing, scan, name, onManage }: { billing?: BusinessBilling; scan: AiScanUsage; name: string; onManage?: () => void }) {
  const month = currentMonth(billing);
  const action = onManage && <Button variant="outline" size="sm" onClick={onManage} aria-label={`Set limit and price for ${name}`}><Settings2 className="size-3.5" />Limit and price</Button>;
  return <Panel title="AI scans and charges" description="Only successful scans are charged. Months are calendar months (UTC)." action={action}>
    {!billing || !month ? <p className="px-5 py-8 text-center text-sm text-muted-foreground">Charges could not be loaded right now.</p>
      : <div className="space-y-5 p-4 sm:p-5">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <StatTile label="Charge this month" value={formatCents(month.chargeCents)} hint={`${month.scans} successful ${month.scans === 1 ? "scan" : "scans"}`} />
          <StatTile label="Price per scan" value={formatCents(billing.priceCents)} hint="For new scans" />
          <StatTile label="Used this month" value={scan.enabled ? `${scan.thisMonth} / ${scan.monthlyLimit}` : "Off"} hint="Shared by all branches" />
          <StatTile label="Azure cost, at most" value={formatCents(Math.ceil(scan.thisMonth * AZURE_MAX_CENTS_PER_SCAN))} hint="This month, estimate" />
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
        <p className="text-xs text-muted-foreground">Used includes failed scans that still cost a page, so it can be higher than charged scans. A new price applies to new scans only.</p>
      </div>}
  </Panel>;
}
