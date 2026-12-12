"use client";
import { useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Banner } from "@/components/shared/Banner";
import type { PlatformBusiness } from "../data";
import type { BusinessBilling } from "../billing-model";
import type { BusinessScans } from "../scan-health";
import type { BusinessUsage } from "../usage-model";
import { AiScanDialog, type AiScanTarget } from "./AiScanDialog";
import { StatusPill } from "./BusinessCard";
import { MonthlyBars } from "./MonthlyBars";
import { Panel } from "./ConsoleUi";
import { ScanBillingPanel } from "./ScanBillingPanel";
import { useHeadingFocus } from "./useViewFocus";

/**
 * One business within Usage: its AI scans per month, charges, and the scan limit and price. The rest of the
 * business (setup, people, activity) is on its page under Businesses.
 */
export function BusinessScanView({ business, usage, scans, billing, now, canManage, onBack, onSaved }: {
  business: PlatformBusiness; usage: BusinessUsage; scans?: BusinessScans; billing?: BusinessBilling; now: number; canManage: boolean; onBack: () => void; onSaved: () => void;
}) {
  const [managing, setManaging] = useState<AiScanTarget | null>(null);
  const [notice, setNotice] = useState("");
  const heading = useHeadingFocus<HTMLHeadingElement>(business.id);
  // Without the current price only the switch and limit can be changed; the price is kept.
  const manage = canManage && business.status !== "provisioning"
    ? () => setManaging({ businessId: business.id, name: business.name, scan: usage.aiScan, priceCents: billing?.priceCents }) : undefined;

  return <div className="space-y-6">
    <Button variant="ghost" size="sm" onClick={onBack} className="-ml-2"><ArrowLeft className="size-4" />All businesses</Button>
    <div className="flex flex-wrap items-center gap-2">
      <h2 ref={heading} tabIndex={-1} className="text-lg font-semibold tracking-tight outline-none">{business.name}</h2>
      <StatusPill status={business.status} />
    </div>
    {notice && <Banner tone="success">{notice}</Banner>}

    <Panel title="AI scans per month" description={usage.aiScan.enabled ? `Last 6 months · limit ${usage.aiScan.monthlyLimit} a month` : "Last 6 months · AI scanning is off"}>
      <div className="p-4 sm:p-5"><MonthlyBars label={`AI scans per month for ${business.name}`} months={usage.aiScan.months} limit={usage.aiScan.enabled ? usage.aiScan.monthlyLimit : undefined} height={140} /></div>
    </Panel>

    {business.status !== "provisioning"
      ? <ScanBillingPanel usage={usage} scans={scans} billing={billing} name={business.name} now={now} onManage={manage} />
      : <p className="text-sm text-muted-foreground">AI scanning can be set up once the business is active.</p>}

    <AiScanDialog target={managing} onClose={() => setManaging(null)}
      onSaved={() => { setManaging(null); setNotice(`AI scanning updated for ${business.name}.`); onSaved(); }} />
  </div>;
}
