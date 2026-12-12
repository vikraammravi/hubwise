"use client";
import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Banner } from "@/components/shared/Banner";
import { addEmailDomain, setEmailSender, verifyEmailDomain, type DomainChange } from "../data";
import { DOMAIN_STATUS_LABELS, type DomainRecord, type SendingDomainState } from "../email-model";

const statusTone = (status: string) => status === "verified" ? "bg-emerald-100 text-emerald-800" : status === "failed" || status === "partially_failed" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-800";
export function DomainStatusPill({ status }: { status: string }) {
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${statusTone(status)}`}>{DOMAIN_STATUS_LABELS[status] ?? status}</span>;
}

function CopyValue({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  // One line however long the value (a DKIM key is hundreds of characters): the copy button copies all of it.
  return <div className="flex min-w-0 items-center gap-1">
    <code title={value} className="min-w-0 flex-1 truncate rounded bg-muted px-1.5 py-1 text-xs">{value}</code>
    <Button type="button" size="icon" variant="ghost" className="size-7 shrink-0" aria-label={`Copy ${label}`}
      onClick={() => { void navigator.clipboard?.writeText(value).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }); }}>
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
    </Button>
  </div>;
}

function RecordsTable({ records }: { records: DomainRecord[] }) {
  return <div className="overflow-x-auto rounded-lg border">
    <table className="w-full min-w-[600px] table-fixed text-sm" aria-label="DNS records to add">
      <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
        <tr><th scope="col" className="w-16 px-3 py-2 font-medium">Type</th><th scope="col" className="w-44 px-3 py-2 font-medium">Name</th><th scope="col" className="px-3 py-2 font-medium">Value</th><th scope="col" className="w-16 px-3 py-2 font-medium">Priority</th><th scope="col" className="w-36 px-3 py-2 font-medium">Status</th></tr>
      </thead>
      <tbody className="divide-y align-middle">
        {records.map(record => <tr key={`${record.type}-${record.name}-${record.value}`}>
          <td className="px-3 py-2 font-medium">{record.type}</td>
          <td className="px-3 py-2"><CopyValue value={record.name} label={`${record.type} name ${record.name}`} /></td>
          <td className="px-3 py-2"><CopyValue value={record.value} label={`${record.type} value for ${record.name}`} /></td>
          <td className="px-3 py-2">{record.priority ?? "—"}</td>
          <td className="px-3 py-2"><DomainStatusPill status={record.status} /></td>
        </tr>)}
      </tbody>
    </table>
  </div>;
}

type Message = { tone: "success" | "warn" | "danger"; text: string };

/**
 * One owner's sending domain (Hubwise's, or a business's): add it, copy its DNS records into the domain's
 * DNS provider, and check verification. Once verified, emails come from notifications@<domain>, or from an
 * address chosen at the domain such as its mailbox (which then receives the replies). Changing or removing
 * the domain is offered next to it (the business's email view, or Sender settings for Hubwise).
 */
export function SendingDomainManager({ owner, domain, domainManagement, onChange }: {
  owner: string | null; domain: SendingDomainState | null; domainManagement: boolean; onChange: (change: DomainChange) => void;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<null | "add" | "verify" | "sender">(null);
  const [message, setMessage] = useState<Message | null>(null);
  // A removed domain clears the last message (adjusted during render).
  const [shown, setShown] = useState(domain?.name ?? null);
  if ((domain?.name ?? null) !== shown) { setShown(domain?.name ?? null); if (!domain) setMessage(null); }
  async function run(kind: "add" | "verify" | "sender", action: () => Promise<DomainChange>, success: (change: DomainChange) => Message) {
    setBusy(kind); setMessage(null);
    try { const change = await action(); onChange(change); setMessage(success(change)); }
    catch (error) { setMessage({ tone: "danger", text: error instanceof Error ? error.message : "Something went wrong." }); }
    finally { setBusy(null); }
  }
  const verified = domain?.status === "verified";
  const id = owner ?? "platform";

  return <div className="space-y-4">
    {!domainManagement && <Banner tone="warn">Domain management requires an email provider key with full access on this environment.</Banner>}
    {message && <Banner tone={message.tone}>{message.text}</Banner>}

    {!domain ? <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); void run("add", () => addEmailDomain(owner, name.trim().toLowerCase()), () => ({ tone: "success", text: "Domain added. Copy the DNS records below into the domain's DNS provider, then check verification." })); }}>
      <div className="min-w-56 flex-1 space-y-1">
        <Label htmlFor={`sending-domain-${id}`}>Domain</Label>
        <Input id={`sending-domain-${id}`} placeholder="example.com" value={name} onChange={event => setName(event.target.value)} disabled={!domainManagement || busy !== null} autoComplete="off" />
      </div>
      <Button type="submit" disabled={!domainManagement || busy !== null || !name.trim()}>{busy === "add" ? "Adding…" : "Add domain"}</Button>
    </form> : <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-base font-semibold">{domain.name}</p>
          <p className="text-xs text-muted-foreground">{verified ? `Verified. Emails come from ${domain.sender}.` : `Add these records at the domain's DNS provider. Once verified, emails come from ${domain.sender}. Verification usually completes within a few hours.`}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <DomainStatusPill status={domain.status} />
          <Button size="sm" variant="outline" disabled={!domainManagement || busy !== null} onClick={() => void run("verify", () => verifyEmailDomain(owner), change => change.domain?.status === "verified"
            ? { tone: "success", text: `Domain verified. Emails now come from ${change.domain.sender}.` } : { tone: "warn", text: "Not verified yet. DNS changes can take a while; check again later." })}>
            {busy === "verify" ? "Checking…" : "Check verification"}
          </Button>
        </div>
      </div>
      {verified && <FromAddress key={domain.sender ?? domain.name} owner={owner} domain={domain} disabled={busy !== null}
        save={local => run("sender", () => setEmailSender(owner, local), change => ({ tone: "success", text: `Emails now come from ${change.domain?.sender ?? "the chosen address"}.` }))} />}
      {domain.records ? (domain.records.length ? <RecordsTable records={domain.records} /> : null)
        : <p className="text-sm text-muted-foreground">DNS records are unavailable right now. Try again shortly.</p>}
    </>}
  </div>;
}

/** The address emails come from at a verified domain: notifications@ by default, or one such as the business's mailbox. */
function FromAddress({ owner, domain, disabled, save }: { owner: string | null; domain: SendingDomainState; disabled: boolean; save: (local: string | null) => Promise<void> }) {
  const current = domain.sender?.split("@")[0] ?? "notifications";
  const [local, setLocal] = useState(current);
  const id = `from-address-${owner ?? "platform"}`;
  const isDefault = current === "notifications";
  return <form className="space-y-1.5 rounded-lg border bg-muted/30 p-3" onSubmit={event => { event.preventDefault(); void save(local.trim() || null); }}>
    <Label htmlFor={id}>From address</Label>
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex min-w-0 flex-1 items-center rounded-md border bg-background focus-within:ring-2 focus-within:ring-ring/50">
        <Input id={id} value={local} onChange={event => setLocal(event.target.value)} disabled={disabled} autoComplete="off" className="min-w-0 flex-1 border-0 shadow-none focus-visible:ring-0" />
        <span className="shrink-0 pr-3 text-sm text-muted-foreground">@{domain.name}</span>
      </div>
      <Button type="submit" size="sm" disabled={disabled || !local.trim() || local.trim().toLowerCase() === current}>Save</Button>
      {!isDefault && <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => void save(null)}>Use notifications@</Button>}
    </div>
    <p className="text-xs text-muted-foreground">{isDefault
      ? "Use a mailbox at this domain (for example the one in Hostinger) to receive replies there. notifications@ has no inbox, so its replies go to the reply-to address."
      : "Replies come back to this mailbox. Invoices with an invoice email of their own still send replies there."}</p>
  </form>;
}
