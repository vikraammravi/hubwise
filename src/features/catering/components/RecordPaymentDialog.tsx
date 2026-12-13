"use client";

import { useState } from "react";
import { FormDialog } from "@/components/shared/FormDialog";
import { FormField } from "@/components/shared/FormField";
import { Input } from "@/components/ui/input";
import { recordCateringPayment } from "@/features/catering/data";
import { cateringBalance, paymentIsDue } from "@/features/catering/domain";
import { formatMoney } from "@/lib/format";
import type { CateringEvent } from "@/lib/supabase/types";

/** Adds a payment to a booking. Paying the rest of a past event completes it. */
export function RecordPaymentDialog({ event, onOpenChange, onSaved }: {
  event: CateringEvent; onOpenChange: (open: boolean) => void; onSaved: (message: string) => void;
}) {
  const balance = cateringBalance(event);
  const [amount, setAmount] = useState(balance.toFixed(2));
  async function save() {
    const paid = Number(amount);
    if (!amount.trim() || !Number.isFinite(paid) || paid <= 0 || Math.round(paid * 100) > Math.round(balance * 100)) throw new Error(`Enter an amount between CA$0.01 and ${formatMoney(balance)}.`);
    await recordCateringPayment(event, paid);
    const left = Math.round((balance - paid) * 100) / 100;
    onSaved(left > 0 ? `Payment recorded. ${formatMoney(left)} is still due from ${event.customer_name}.`
      : paymentIsDue(event) ? `${event.customer_name} has paid in full. The event is now Completed.` : `${event.customer_name} has paid in full.`);
  }
  return <FormDialog open onOpenChange={onOpenChange} title="Record Payment" description={`${event.customer_name} · ${formatMoney(balance)} due of ${formatMoney(event.total_amount)}`} submitLabel="Save Payment" onSubmit={save}>
    <FormField label="Amount Received (CA$)" htmlFor="catering-payment" required>
      <Input id="catering-payment" type="number" inputMode="decimal" step="0.01" min="0.01" max={balance} value={amount} onChange={(event) => setAmount(event.target.value)} required />
    </FormField>
  </FormDialog>;
}
