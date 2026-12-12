"use client";
import { useState } from "react";
import { FileText, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { removeEmailDomain, setEmailReplyTo, type DomainChange } from "../data";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Trash2 } from "lucide-react";
import { SendingDomainManager } from "./SendingDomainManager";
import { EMAIL_KIND_LABELS, EMAIL_REASON_LABELS, emailFailures, type EmailOutcome, type EmailQuota, type EmailStatus } from "../email-model";
import { Panel, StatTile } from "./ConsoleUi";

const when = (value: string) => new Date(value).toLocaleString("en-CA", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const validAddress = (value: string) => value.length <= 254 && /^[^@\s<>",;]+@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(value);

function DeliveryPill({ active }: { active: boolean }) {
  return <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium", active ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800")}>
    <span className={cn("size-1.5 rounded-full", active ? "bg-emerald-600" : "bg-amber-600")} aria-hidden />{active ? "Active" : "Not configured"}
  </span>;
}

/**
 * A slim bar at the top of Email: whether delivery is active, the from and reply-to addresses at a glance,
 * and a settings button that opens the sender settings in a side panel.
 */
export function EmailSenderBar({ email, onSaved, onDomainChange, onTemplates }: { email: EmailStatus; onSaved: (email: EmailStatus) => void; onDomainChange: (change: DomainChange) => void; onTemplates?: () => void }) {
  const [open, setOpen] = useState(false);
  return <section aria-label="Sender" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border bg-card px-4 py-3 shadow-xs sm:px-5">
    <DeliveryPill active={email.configured} />
    <dl className="flex min-w-0 flex-1 flex-wrap gap-x-5 gap-y-1 text-sm">
      <div className="flex min-w-0 gap-1.5"><dt className="text-muted-foreground">From</dt><dd className="truncate font-medium">{email.sender ?? "—"}</dd></div>
      <div className="flex min-w-0 gap-1.5"><dt className="text-muted-foreground">Replies to</dt><dd className="truncate font-medium">{email.replyTo ?? "Not set"}</dd></div>
    </dl>
    <div className="flex flex-wrap gap-2">
      {onTemplates && <Button variant="outline" size="sm" onClick={onTemplates}><FileText className="size-4" />Templates</Button>}
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}><Settings className="size-4" />Sender settings</Button>
    </div>
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>Sender settings</SheetTitle>
          <SheetDescription>How Hubwise sends password resets and invoices.</SheetDescription>
        </SheetHeader>
        <EmailSettingsForm email={email} onSaved={onSaved} />
        <HubwiseDomain email={email} onChange={onDomainChange} />
      </SheetContent>
    </Sheet>
  </section>;
}

/** Hubwise's own sending domain: used for the console and every business without a verified domain of its own. */
function HubwiseDomain({ email, onChange }: { email: EmailStatus; onChange: (change: DomainChange) => void }) {
  const [removing, setRemoving] = useState(false);
  const domain = email.domain ?? null;
  return <section aria-label="Hubwise sending domain" className="space-y-3 border-t px-4 pt-4 pb-6">
    <div className="flex items-start justify-between gap-3">
      <div>
        <h3 className="text-sm font-semibold">Hubwise sending domain</h3>
        <p className="text-xs text-muted-foreground">The from address for the console and every business without a verified domain of its own.</p>
      </div>
      {domain && <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" disabled={!email.domainManagement} onClick={() => setRemoving(true)}><Trash2 className="size-4" />Remove</Button>}
    </div>
    <SendingDomainManager owner={null} domain={domain} domainManagement={!!email.domainManagement} onChange={onChange} />
    <ConfirmDialog open={removing} onOpenChange={setRemoving} title={`Remove ${domain?.name ?? "this domain"}?`} confirmLabel="Remove domain"
      description={`${domain?.createdHere === false ? "It is unlinked here and stays in the email provider account, since it was there before." : "It is deleted from the email provider too."} Hubwise emails go back to the default sender.`}
      onConfirm={async () => onChange(await removeEmailDomain(null))} />
  </section>;
}

/** The sender settings: delivery, from address, provider and limit (read-only), and the editable reply-to address. */
export function EmailSettingsForm({ email, onSaved }: { email: EmailStatus; onSaved: (email: EmailStatus) => void }) {
  const [replyTo, setReplyTo] = useState(email.replyTo ?? "");
  // A newer saved address (another tab, the periodic refresh) replaces the field (adjusted during render).
  const [savedReplyTo, setSavedReplyTo] = useState(email.replyTo ?? "");
  if ((email.replyTo ?? "") !== savedReplyTo) { setSavedReplyTo(email.replyTo ?? ""); setReplyTo(email.replyTo ?? ""); }
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const value = replyTo.trim().toLowerCase();
  const changed = value !== (email.replyTo ?? "");

  async function save() {
    setSaving(true); setMessage(null);
    try { const next = await setEmailReplyTo(value); onSaved(next); setMessage({ ok: true, text: value ? `Replies now go to ${value}.` : "Reply address cleared." }); }
    catch (error) { setMessage({ ok: false, text: error instanceof Error ? error.message : "Unable to save the reply address." }); }
    finally { setSaving(false); }
  }

  return <div className="space-y-6 px-4">
    <form className="space-y-1.5" onSubmit={event => { event.preventDefault(); if (changed && (!value || validAddress(value))) void save(); }}>
      <Label htmlFor="email-reply-to">Reply-to address</Label>
      <div className="flex gap-2">
        <Input id="email-reply-to" type="email" className="min-w-0 flex-1" placeholder="name@example.com" value={replyTo} onChange={event => setReplyTo(event.target.value)} disabled={saving} aria-describedby="email-reply-to-help" />
        <Button type="submit" disabled={saving || !changed || (!!value && !validAddress(value))}>{saving ? "Saving…" : "Save"}</Button>
      </div>
      <p id="email-reply-to-help" className={cn("text-xs", message && !message.ok ? "text-destructive" : "text-muted-foreground")} role={message ? "status" : undefined}>
        {message?.text ?? "Replies to Hubwise emails go here. A business's invoice email is used for its own emails when set."}
      </p>
    </form>

    <dl className="space-y-3 border-t pt-4 text-sm">
      <div><dt className="text-xs text-muted-foreground">Delivery</dt><dd className="mt-1"><DeliveryPill active={email.configured} /></dd></div>
      <div><dt className="text-xs text-muted-foreground">From</dt>
        <dd className="font-medium">{email.sender ?? "—"} <span className="text-xs font-normal text-muted-foreground">{email.senderSource === "console" ? "Hubwise domain" : "Default"}</span>
          <span className="block text-xs font-normal text-muted-foreground">{email.senderSource === "console" ? "Set by the Hubwise sending domain." : email.sender?.endsWith("@resend.dev") ? "The provider's test address: it reaches only the provider account's owner until a Hubwise sending domain is verified." : "The environment's default sender, until a Hubwise sending domain is verified."} Businesses with a verified domain of their own send from it instead.</span></dd></div>
      <div><dt className="text-xs text-muted-foreground">Provider</dt><dd className="font-medium capitalize">{email.provider}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Daily limit</dt><dd className="font-medium tabular-nums">{email.dailyCap} emails <span className="text-xs font-normal text-muted-foreground">Toronto time</span></dd></div>
    </dl>
  </div>;
}

/** Emails not delivered in the last 7 days, by kind and reason. Shown only when there are any. */
export function DeliveryIssuesPanel({ week }: { week: EmailOutcome[] | null | undefined }) {
  const failures = emailFailures(week ?? null);
  if (!failures.length) return null;
  return <Panel title="Delivery issues" description="Last 7 days, by reason">
    <ul className="divide-y text-sm">
      {failures.map(row => <li key={`${row.kind}-${row.status}-${row.reason}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 sm:px-5">
        <span>{EMAIL_KIND_LABELS[row.kind]} <span className="text-muted-foreground">· {EMAIL_REASON_LABELS[row.reason ?? ""] ?? row.status}</span></span>
        <span className="text-xs text-muted-foreground tabular-nums">{row.count} · last {when(row.latest)}</span>
      </li>)}
    </ul>
  </Panel>;
}

const formatDate = (value: string) => new Date(value).toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "UTC" });
const number = (value: number) => value.toLocaleString("en-CA");

/** The provider plan's allowance, like the AI scanner credits: emails left this period, when it resets, and today. */
export function EmailAllowancePanel({ quota, provider }: { quota: EmailQuota | null | undefined; provider: string }) {
  if (!quota) return null;
  const left = Math.max(0, quota.monthLimit - quota.monthUsed);
  const dayLeft = Math.max(0, quota.dayLimit - quota.dayUsed);
  return <Panel title={`Email allowance (${provider.charAt(0).toUpperCase()}${provider.slice(1)})`} description={quota.monthSource === "provider"
    ? "As the provider last reported, for every environment using this account."
    : "Counted by this environment. Updates with the provider's figure after the next email."}>
    <div className="space-y-3 p-4 sm:p-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Emails left" value={number(left)} hint={`of ${number(quota.monthLimit)} this period`} />
        <StatTile label="Resets" value={formatDate(quota.resetsAt)} hint="Monthly allowance" />
        <StatTile label="Left today" value={number(dayLeft)} hint={`of ${number(quota.dayLimit)}, resets at midnight UTC`} />
        <StatTile label="Used this period" value={number(quota.monthUsed)} hint={quota.monthSource === "provider" ? "Whole provider account" : "This environment"} />
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="meter" aria-label="Emails left this period" aria-valuemin={0} aria-valuemax={quota.monthLimit} aria-valuenow={left}>
        <div className="h-full rounded-full bg-primary" style={{ width: `${quota.monthLimit ? Math.min(100, left / quota.monthLimit * 100) : 0}%` }} />
      </div>
      {left < quota.monthLimit * 0.1 && <p className="text-xs font-medium text-amber-700">Fewer than 10% of this period&apos;s emails are left. Emails stop when the allowance runs out.</p>}
    </div>
  </Panel>;
}
