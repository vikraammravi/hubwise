"use client";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Banner } from "@/components/shared/Banner";
import { updateBusinessAiScan } from "../data";
import { priceFromInput } from "../billing-model";
import { AI_SCAN_MAX_MONTHLY, PLATFORM_SCAN_CEILING, type AiScanUsage } from "../usage-model";

export type AiScanTarget = { businessId: string; name: string; scan: AiScanUsage; priceCents?: number };

function AiScanForm({ target, onClose, onSaved }: { target: AiScanTarget; onClose: () => void; onSaved: () => void }) {
  const [enabled, setEnabled] = useState(target.scan.enabled);
  const [limit, setLimit] = useState(String(target.scan.monthlyLimit));
  const [price, setPrice] = useState(target.priceCents === undefined ? "" : (target.priceCents / 100).toFixed(2));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save(event: FormEvent) {
    event.preventDefault();
    const monthlyLimit = Number(limit);
    if (!/^\d+$/.test(limit.trim()) || monthlyLimit > AI_SCAN_MAX_MONTHLY) { setError(`Enter a whole number of scans from 0 to ${AI_SCAN_MAX_MONTHLY}.`); return; }
    const priceCents = target.priceCents === undefined ? undefined : priceFromInput(price);
    if (priceCents === null) { setError("Enter a price from 0.00 to 10.00."); return; }
    setBusy(true); setError("");
    try { await updateBusinessAiScan(target.businessId, { enabled, monthlyLimit, priceCents }); onSaved(); }
    catch (error) { setError(error instanceof Error ? error.message : "Unable to update AI scanning."); setBusy(false); }
  }

  return <form onSubmit={save} className="space-y-5">
    {error && <Banner tone="danger">{error}</Banner>}
    <label className="flex items-start gap-3 rounded-lg border p-3">
      <input type="checkbox" className="mt-0.5 size-4 accent-[var(--primary)]" checked={enabled} onChange={event => setEnabled(event.target.checked)} disabled={busy} />
      <span>
        <span className="block text-sm font-medium">AI scanning on</span>
        <span className="block text-xs text-muted-foreground">When off, staff can still upload receipts and enter details by hand.</span>
      </span>
    </label>
    <div className="space-y-2">
      <Label htmlFor="ai-scan-limit">Scans a month</Label>
      <Input id="ai-scan-limit" inputMode="numeric" value={limit} onChange={event => setLimit(event.target.value)} disabled={busy} aria-describedby="ai-scan-limit-help" className="w-32" />
      <p id="ai-scan-limit-help" className="text-xs text-muted-foreground">
        Shared by the hub and all branches, each calendar month (UTC). Used so far: {target.scan.thisMonth}. All businesses together stop at {PLATFORM_SCAN_CEILING} a month. Each person can run 10 a day. The default is 100.
      </p>
    </div>
    {target.priceCents !== undefined && <div className="space-y-2">
      <Label htmlFor="ai-scan-price">Price per scan (CA$)</Label>
      <Input id="ai-scan-price" inputMode="decimal" value={price} onChange={event => setPrice(event.target.value)} disabled={busy} aria-describedby="ai-scan-price-help" className="w-32" />
      <p id="ai-scan-price-help" className="text-xs text-muted-foreground">
        What this business is charged for each successful scan. Applies to new scans only. The default, 0.03, is about what LlamaIndex charges for a two-page scan once the free monthly credits are used up. Enter 0 to not charge.
      </p>
    </div>}
    <div className="flex justify-end gap-2">
      <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
      <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
    </div>
  </form>;
}

/** Superadmin control for one business's AI scanning. */
export function AiScanDialog({ target, onClose, onSaved }: { target: AiScanTarget | null; onClose: () => void; onSaved: () => void }) {
  return <Dialog open={target !== null} onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>AI scanning</DialogTitle>
        <DialogDescription>Receipt and invoice scanning for {target?.name}.</DialogDescription>
      </DialogHeader>
      {target && <AiScanForm key={target.businessId} target={target} onClose={onClose} onSaved={onSaved} />}
    </DialogContent>
  </Dialog>;
}
