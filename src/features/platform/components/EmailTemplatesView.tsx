"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Banner } from "@/components/shared/Banner";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { LoadingState } from "@/components/shared/Spinner";
import { cn } from "@/lib/utils";
import { fetchEmailTemplates, resetEmailTemplate, saveEmailTemplate, type EmailTemplateEntry, type PlatformBusiness } from "../data";
import { DEFAULT_EMAIL_TEMPLATES, EMAIL_TEMPLATE_INFO, EMAIL_TEMPLATE_KINDS, EMAIL_TEMPLATE_LIMITS, emailTemplateProblems, exampleValues, renderEmail,
  type EmailBrand, type EmailTemplateContent, type EmailTemplateField, type EmailTemplateKind } from "../email-templates";
import { Panel } from "./ConsoleUi";
import { useHeadingFocus } from "./useViewFocus";

const HUBWISE_PREVIEW: EmailBrand = { name: "Hubwise", accent: "#0f766e", logoUrl: null };
const FIELDS: { field: EmailTemplateField; label: string; multiline?: boolean; hint?: string }[] = [
  { field: "subject", label: "Subject" },
  { field: "heading", label: "Heading" },
  { field: "body", label: "Message", multiline: true, hint: "Each line becomes a paragraph." },
  { field: "button", label: "Button text", hint: "The button's link is set by Hubwise (the reset link, sign-in or the invoice)." },
  { field: "footer", label: "Footer", hint: "Optional small print under the button." },
];

const brandOf = (business: PlatformBusiness | undefined): EmailBrand => business
  ? { name: business.branding?.display_name || business.name, accent: business.branding?.accent ?? null, logoUrl: business.branding?.logo_url ?? null }
  : HUBWISE_PREVIEW;

/**
 * The words of each email Hubwise sends. The default applies to every business (and the console); a business
 * can have its own. The preview uses the business's branding and example values, exactly as it will be sent.
 */
export function EmailTemplatesView({ businesses, onBack }: { businesses: PlatformBusiness[]; onBack: () => void }) {
  const heading = useHeadingFocus<HTMLHeadingElement>("templates");
  const [scope, setScope] = useState<string>("");
  const [kind, setKind] = useState<EmailTemplateKind>("password_reset");
  // The loaded templates belong to one scope; anything else on screen is still loading.
  const [state, setState] = useState<{ scope: string | null; error: string | null; entries: EmailTemplateEntry[] | null }>({ scope: null, error: null, entries: null });
  const businessId = scope || null;
  const business = businesses.find(entry => entry.id === businessId);
  const loading = state.scope !== scope;
  // The editor restarts after a save or reset (its saved words change), so the outcome is kept here.
  const [notice, setNotice] = useState<{ key: string; text: string } | null>(null);
  const editorKey = `${scope || "default"}-${kind}`;

  useEffect(() => {
    const controller = new AbortController();
    fetchEmailTemplates(scope || null, controller.signal).then(
      entries => { if (!controller.signal.aborted) setState({ scope, error: null, entries }); },
      error => { if (!controller.signal.aborted) setState({ scope, error: error instanceof Error ? error.message : "Unable to load the email templates.", entries: null }); });
    return () => controller.abort();
  }, [scope]);

  const entry = state.entries?.find(candidate => candidate.kind === kind);
  const source = entry?.own ? (businessId ? "own" : "saved-default") : entry?.shared ? "default" : "built-in";
  const saved = entry?.own ?? entry?.shared ?? DEFAULT_EMAIL_TEMPLATES[kind];

  return <div className="space-y-6">
    <Button variant="ghost" size="sm" onClick={onBack} className="-ml-2"><ArrowLeft className="size-4" />Email overview</Button>
    <div>
      <h2 ref={heading} tabIndex={-1} className="text-lg font-semibold tracking-tight outline-none">Email templates</h2>
      <p className="text-sm text-muted-foreground">The words of each email. Branding (name, colour and logo) comes from each business&apos;s Branding settings.</p>
    </div>

    <div className="flex flex-wrap items-end gap-4">
      <div className="space-y-1">
        <Label htmlFor="template-scope">Applies to</Label>
        <select id="template-scope" value={scope} onChange={event => setScope(event.target.value)}
          className="h-9 min-w-60 rounded-md border bg-background px-3 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
          <option value="">Every business (default)</option>
          {businesses.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
        </select>
      </div>
      <div role="group" aria-label="Email" className="flex flex-wrap gap-1 rounded-lg bg-muted p-1">
        {EMAIL_TEMPLATE_KINDS.map(option => {
          const custom = !loading && state.entries?.find(candidate => candidate.kind === option)?.own;
          return <button key={option} type="button" aria-pressed={kind === option} onClick={() => setKind(option)}
            className={cn("rounded-md px-3 py-1.5 text-sm", kind === option ? "bg-background font-medium shadow-xs" : "text-muted-foreground hover:text-foreground")}>
            {EMAIL_TEMPLATE_INFO[option].label}{custom && <span className="ml-1.5 text-xs text-primary">· Edited</span>}
          </button>;
        })}
      </div>
    </div>

    {loading ? <LoadingState label="Loading templates…" />
      : state.error ? <Banner tone="danger">{state.error}</Banner>
      : <TemplateEditor key={`${businessId ?? "default"}-${kind}-${entry?.updatedAt ?? "none"}-${source}`} kind={kind} businessId={businessId}
          businessName={business?.name ?? null} brand={brandOf(business)} saved={saved} source={source}
          notice={notice?.key === editorKey ? notice.text : null}
          onSaved={(entries, text) => { setState({ scope, error: null, entries }); setNotice({ key: editorKey, text }); }} />}
  </div>;
}

function TemplateEditor({ kind, businessId, businessName, brand, saved, source, notice, onSaved }: {
  kind: EmailTemplateKind; businessId: string | null; businessName: string | null; brand: EmailBrand; saved: EmailTemplateContent;
  source: "own" | "saved-default" | "default" | "built-in"; notice: string | null; onSaved: (entries: EmailTemplateEntry[], notice: string) => void;
}) {
  const [draft, setDraft] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(notice ? { tone: "success", text: notice } : null);
  const [resetting, setResetting] = useState(false);
  const focused = useRef<{ field: EmailTemplateField; element: HTMLInputElement | HTMLTextAreaElement } | null>(null);
  const info = EMAIL_TEMPLATE_INFO[kind];
  const problems = emailTemplateProblems(kind, draft);
  const changed = FIELDS.some(({ field }) => draft[field] !== saved[field]);
  const preview = useMemo(() => renderEmail(brand, draft, exampleValues(kind, brand.name), "#"), [brand, draft, kind]);
  const canReset = source === "own" || source === "saved-default";
  const fallsBackTo = businessId ? "the default for every business" : "the built-in words";

  function insert(key: string) {
    const target = focused.current ?? { field: "body" as const, element: null };
    const value = draft[target.field];
    const start = target.element?.selectionStart ?? value.length, end = target.element?.selectionEnd ?? value.length;
    const next = `${value.slice(0, start)}{${key}}${value.slice(end)}`;
    setDraft({ ...draft, [target.field]: next });
    requestAnimationFrame(() => { target.element?.focus(); target.element?.setSelectionRange(start + key.length + 2, start + key.length + 2); });
  }
  async function save() {
    setBusy(true); setMessage(null);
    try { onSaved(await saveEmailTemplate(businessId, kind, draft), "Template saved. The next emails use it."); }
    catch (error) { setMessage({ tone: "danger", text: error instanceof Error ? error.message : "Unable to save the template." }); }
    finally { setBusy(false); }
  }

  return <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
    <Panel title={info.label} description={info.description}
      action={<span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{source === "own" ? `${businessName}'s own` : source === "saved-default" ? "Edited default" : source === "default" ? "Using the default" : "Built-in words"}</span>}>
      <form className="space-y-4 p-4 sm:p-5" onSubmit={event => { event.preventDefault(); if (!Object.keys(problems).length) void save(); }}>
        {message && <Banner tone={message.tone}>{message.text}</Banner>}
        {source === "default" && <p className="text-xs text-muted-foreground">{businessName} uses the default for every business. Saving here gives {businessName} its own words.</p>}
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">Insert a value at the cursor</p>
          <div className="flex flex-wrap gap-1.5">
            {info.placeholders.map(entry => <button key={entry.key} type="button" title={entry.label} onMouseDown={event => event.preventDefault()} onClick={() => insert(entry.key)}
              className="rounded-md border bg-background px-2 py-0.5 font-mono text-xs hover:bg-muted">{`{${entry.key}}`}</button>)}
          </div>
        </div>
        {FIELDS.map(({ field, label, multiline, hint }) => {
          const id = `template-${field}`, problem = problems[field];
          const common = { id, value: draft[field], maxLength: EMAIL_TEMPLATE_LIMITS[field] + 50, disabled: busy, "aria-invalid": !!problem, "aria-describedby": `${id}-note`,
            onFocus: (event: { currentTarget: HTMLInputElement | HTMLTextAreaElement }) => { focused.current = { field, element: event.currentTarget }; } };
          return <div key={field} className="space-y-1">
            <Label htmlFor={id}>{label}</Label>
            {multiline
              ? <textarea {...common} rows={5} onChange={event => setDraft({ ...draft, [field]: event.target.value })}
                  className="w-full rounded-md border bg-background px-3 py-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 aria-invalid:border-destructive" />
              : <Input {...common} onChange={event => setDraft({ ...draft, [field]: event.target.value })} />}
            <p id={`${id}-note`} className={cn("text-xs", problem ? "text-destructive" : "text-muted-foreground")}>{problem ?? hint ?? ""}</p>
          </div>;
        })}
        <div className="flex flex-wrap items-center gap-2 border-t pt-4">
          <Button type="submit" size="sm" disabled={busy || !changed || Object.keys(problems).length > 0}>{busy ? "Saving…" : "Save template"}</Button>
          {changed && <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => { setDraft(saved); setMessage(null); }}>Discard changes</Button>}
          {canReset && <Button type="button" size="sm" variant="outline" className="ml-auto" disabled={busy} onClick={() => setResetting(true)}>Reset to {businessId ? "default" : "built-in"}</Button>}
          {source === "default" && <Button type="button" size="sm" variant="ghost" className="ml-auto" disabled={busy} onClick={() => setDraft(DEFAULT_EMAIL_TEMPLATES[kind])}>Start from built-in words</Button>}
        </div>
      </form>
    </Panel>

    <Panel title="Preview" description={businessId ? `As ${brand.name}'s members will see it, with example values.` : "With Hubwise branding and example values. Each business's email uses its own branding."}>
      <div className="space-y-3 p-4 sm:p-5">
        <p className="text-sm"><span className="text-muted-foreground">Subject: </span><span className="font-medium">{preview.subject}</span></p>
        <iframe title={`Preview of the ${info.label.toLowerCase()} email`} srcDoc={preview.html} sandbox="" className="h-[30rem] w-full rounded-lg border bg-[#f5f5f4]" />
      </div>
    </Panel>

    <ConfirmDialog open={resetting} onOpenChange={setResetting} tone="default" title={`Reset the ${info.label.toLowerCase()} email?`} confirmLabel="Reset"
      description={`Its saved words are removed and ${fallsBackTo} ${businessId ? "is" : "are"} used from the next email.`}
      onConfirm={async () => { onSaved(await resetEmailTemplate(businessId, kind), `Template reset. The next emails use ${fallsBackTo}.`); }} />
  </div>;
}
