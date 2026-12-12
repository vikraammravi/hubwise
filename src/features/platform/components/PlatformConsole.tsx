"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BarChart3, Building2, LayoutDashboard, Mail, Plus, RefreshCw, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Banner } from "@/components/shared/Banner";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { LoadingState } from "@/components/shared/Spinner";
import { SignOutButton } from "@/components/shared/SignOutButton";
import { useAsyncData } from "@/lib/useAsyncData";
import { cn } from "@/lib/utils";
import { activateBusiness, attentionItems, changeBusinessLifecycle, fetchBusinessUsage, fetchBusinesses, fetchEmailStatus, invitationStatus, resolveBusinessInvitation, revokeBusinessInvitation, type AttentionItem, type BusinessLifecycleAction, type PlatformBusiness } from "../data";
import type { BusinessActions } from "./BusinessCard";
import { InitialAdminDialog, type AdminDialogRequest } from "./InitialAdminDialog";
import { PlatformBrand } from "./PlatformBrand";
import { RegisterBusinessDialog } from "./RegisterBusinessDialog";
import { BrandingDialog } from "./BrandingDialog";
import { UsageView } from "./UsageView";
import { EmailView } from "./EmailView";
import { BusinessDetail } from "./BusinessDetail";
import { OverviewView } from "./OverviewView";
import { DirectoryView } from "./DirectoryView";

type Flags = { registrationEnabled?: boolean; ownerAssignmentEnabled?: boolean; invitationsEnabled?: boolean; activationEnabled?: boolean; lifecycleEnabled?: boolean; businessAppOrigin?: string | null };
type View = "overview" | "businesses" | "usage" | "email" | "business";

const NAV: { view: View; label: string; icon: typeof LayoutDashboard }[] = [
  { view: "overview", label: "Overview", icon: LayoutDashboard },
  { view: "businesses", label: "Businesses", icon: Building2 },
  { view: "usage", label: "Usage", icon: BarChart3 },
  { view: "email", label: "Email", icon: Mail },
];
const LIFECYCLE_DIALOG = {
  delete: { title: "Cancel setup", label: "Cancel setup", description: (name: string) => `Permanently delete ${name}: its invitation, pending admin access, logo and settings are removed and its sign-in address is released. The admin's own sign-in account is kept. This cannot be undone.`, notice: (name: string) => `Setup for ${name} was cancelled and the business deleted.` },
  purge: { title: "Delete business", label: "Delete business", description: (name: string) => `Permanently delete ${name} and everything in it: orders, invoices, branches, catalog, stock counts, catering, receipts and their files, its members' access, logo and email domain. Sign-in accounts are kept. This cannot be undone.`, notice: (name: string) => `${name} and all its data were deleted.` },
  suspend: { title: "Suspend business", label: "Suspend", description: (name: string) => `Block business access for members of ${name}. Its data will be kept, and you can restore access later.`, notice: (name: string) => `Access to ${name} is suspended.` },
  restore: { title: "Restore access", label: "Restore", description: (name: string) => `Allow members of ${name} to access their workspace again.`, notice: (name: string) => `Access to ${name} was restored.` },
};

export default function PlatformConsole({ registrationEnabled = false, ownerAssignmentEnabled = false, invitationsEnabled = false, activationEnabled = false, lifecycleEnabled = false, businessAppOrigin = null }: Flags) {
  const list = useAsyncData(fetchBusinesses);
  const businesses = list.data?.businesses;
  const statusUnknown = list.data?.invitationsUnavailable === true;
  const report = useAsyncData(fetchBusinessUsage, { pollInterval: 300000 });
  const email = useAsyncData(fetchEmailStatus, { pollInterval: 300000 });
  const [view, setView] = useState<View>("overview");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Where the business page was opened from, so leaving it returns there.
  const [returnView, setReturnView] = useState<Exclude<View, "business">>("businesses");
  const returnViewRef = useRef(returnView);
  useEffect(() => { returnViewRef.current = returnView; }, [returnView]);
  // The open business lives in the address (?business=<id>) so the back button and links work.
  // Opening pushes one history entry; leaving replaces it, so history does not keep growing.
  // The business whose AI scanning is open under Usage (also opened from a business page).
  const [usageOpenId, setUsageOpenId] = useState<string | null>(null);
  const openBusiness = useCallback((id: string | null) => {
    setSelectedId(id);
    if (id) {
      if (view !== "business") setReturnView(view);
      setView("business");
      window.history.pushState(null, "", `?business=${encodeURIComponent(id)}`);
    } else {
      setView(returnView);
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [view, returnView]);
  useEffect(() => {
    const sync = () => {
      const id = new URLSearchParams(window.location.search).get("business");
      if (id) { setSelectedId(id); setView("business"); }
      else { setSelectedId(null); setView(current => current === "business" ? returnViewRef.current : current); }
    };
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  const selected = selectedId ? businesses?.find(business => business.id === selectedId) ?? null : null;
  const [registering, setRegistering] = useState(false);
  const [notice, setNotice] = useState("");
  const [adminRequest, setAdminRequest] = useState<AdminDialogRequest | null>(null);
  const [activating, setActivating] = useState<PlatformBusiness | null>(null);
  const [revoking, setRevoking] = useState<PlatformBusiness | null>(null);
  const [resolving, setResolving] = useState<PlatformBusiness | null>(null);
  const [branding, setBranding] = useState<PlatformBusiness | null>(null);
  const [lifecycle, setLifecycle] = useState<{ business: PlatformBusiness; action: BusinessLifecycleAction } | null>(null);
  const lifecycleDialog = lifecycle && LIFECYCLE_DIALOG[lifecycle.action];

  const actions: BusinessActions = {
    inviteEnabled: registrationEnabled && invitationsEnabled,
    assignEnabled: registrationEnabled && ownerAssignmentEnabled,
    activationEnabled: registrationEnabled && activationEnabled,
    invitationStatusUnknown: statusUnknown,
    businessAppOrigin,
    onSetUpAdmin: business => setAdminRequest({ business }),
    onReissue: business => setAdminRequest({ business, name: business.invitation?.name, email: business.invitation?.email }),
    onRevoke: business => setRevoking(business),
    onActivate: business => setActivating(business),
    onResolve: business => setResolving(business),
    onBranding: registrationEnabled ? business => setBranding(business) : undefined,
    onLifecycle: lifecycleEnabled ? (business, action) => setLifecycle({ business, action }) : undefined,
    onOpen: business => openBusiness(business.id),
  };

  const attention = useMemo(() => attentionItems(businesses ?? [], undefined, statusUnknown), [businesses, statusUnknown]);
  const attentionIds = useMemo(() => new Set(attention.map(item => item.business.id)), [attention]);

  async function activate() {
    if (!activating) return;
    await activateBusiness(activating.id);
    setNotice(`${activating.name} is active. Its admin can now sign in to the business application.`);
    await list.refresh(true);
  }
  async function resolve() {
    if (!resolving) return;
    const outcome = await resolveBusinessInvitation(resolving.id);
    setNotice(outcome === "completed"
      ? `The admin account for ${resolving.name} was finished. Review it, then activate the business.`
      : `The interrupted invitation for ${resolving.name} was cancelled. Issue a new link to continue.`);
    await list.refresh(true);
  }
  async function revoke() {
    if (!revoking) return;
    await revokeBusinessInvitation(revoking.id);
    setNotice(`The invitation for ${revoking.name} no longer works.`);
    await list.refresh(true);
  }
  async function confirmLifecycle(typed: string) {
    if (!lifecycle || !lifecycleDialog) return;
    // The server checks the name the admin typed, not the one this page shows (it may have been renamed).
    await changeBusinessLifecycle(lifecycle.business.id, lifecycle.action, typed);
    if ((lifecycle.action === "delete" || lifecycle.action === "purge") && selectedId === lifecycle.business.id) openBusiness(null);
    setNotice(lifecycleDialog.notice(lifecycle.business.name));
    await list.refresh(true);
  }
  function attentionAction(item: AttentionItem) {
    const { business, reason } = item;
    if (reason === "interrupted" && actions.inviteEnabled) return <Button size="sm" variant="outline" onClick={() => actions.onResolve(business)}>Resolve</Button>;
    if (reason === "ready" && actions.activationEnabled) return <Button size="sm" onClick={() => actions.onActivate(business)}>Activate</Button>;
    if (reason === "expiring" && actions.inviteEnabled) return <Button size="sm" variant="outline" onClick={() => actions.onReissue(business)}>Reissue</Button>;
    if ((reason === "expired" || reason === "no-admin") && (actions.inviteEnabled || actions.assignEnabled)) return <Button size="sm" variant="outline" onClick={() => actions.onSetUpAdmin(business)}>{actions.inviteEnabled ? "Invite" : "Assign"}</Button>;
    return null;
  }

  const heading = view === "overview" ? { title: "Overview", subtitle: "Onboarding health across every business on the platform." }
    : view === "usage" ? { title: "Usage", subtitle: "AI scanning and activity across the platform." }
    : view === "email" ? { title: "Email", subtitle: "Password resets and invoices sent to branches." }
    : view === "business" ? { title: "Businesses", subtitle: "One business: health, setup, usage and activity." }
    : { title: "Businesses", subtitle: "Register businesses, invite their first admin and activate them." };

  return <div className="flex min-h-screen flex-col bg-background lg:flex-row">
    <aside className="flex flex-col bg-sidebar text-sidebar-foreground lg:sticky lg:top-0 lg:h-screen lg:w-60 lg:shrink-0">
      <div className="flex items-center justify-between gap-3 px-4 py-4 lg:px-5 lg:py-5">
        <PlatformBrand tone="inverse" subtitle="Superadmin" />
        <div className="lg:hidden"><SignOutButton variant="compact" /></div>
      </div>
      <nav aria-label="Platform navigation" className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-col lg:px-3 lg:pb-0">
        {NAV.map(item => <button key={item.view} type="button" aria-current={view === item.view || (view === "business" && item.view === "businesses") ? "page" : undefined} onClick={() => { if (selectedId) { setSelectedId(null); window.history.replaceState(null, "", window.location.pathname); } if (item.view === "usage") setUsageOpenId(null); setView(item.view); }}
          className={cn("flex shrink-0 items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors", view === item.view || (view === "business" && item.view === "businesses") ? "bg-sidebar-accent text-sidebar-accent-foreground" : "text-slate-400 hover:bg-sidebar-accent/60 hover:text-white")}>
          <item.icon className="size-4" aria-hidden />{item.label}
          {item.view === "businesses" && attention.length > 0 && <span className="ml-auto rounded-full bg-indigo-500/20 px-1.5 text-[11px] font-semibold text-indigo-200">{attention.length}</span>}
        </button>)}
      </nav>
      <div className="mt-auto hidden border-t border-sidebar-border p-4 lg:block">
        <p className="mb-3 flex items-center gap-2 text-xs text-slate-400"><ShieldCheck className="size-3.5" aria-hidden />Platform access only — no customer data.</p>
        <SignOutButton variant="compact" />
      </div>
    </aside>

    <div className="flex min-w-0 flex-1 flex-col">
      <header className="sticky top-0 z-10 border-b bg-background/85 backdrop-blur supports-[backdrop-filter]:bg-background/70">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div className="min-w-0">
            <h1 className="text-xl font-semibold tracking-tight">{heading.title}</h1>
            <p className="text-sm text-muted-foreground">{heading.subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => { void list.refresh(true); void report.refresh(true); void email.refresh(true); }} disabled={list.loading} aria-label="Refresh"><RefreshCw className={cn("size-4", list.loading && "animate-spin")} /><span className="hidden sm:inline">Refresh</span></Button>
            {/* Registering a business belongs with the business list, so the button lives there only. */}
            {registrationEnabled && view === "businesses" && <Button size="sm" onClick={() => setRegistering(true)}><Plus className="size-4" />Add business</Button>}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full min-w-0 max-w-6xl flex-1 space-y-6 px-4 py-6 sm:px-6">
        {!registrationEnabled && <Banner tone="info">Business registration is not enabled in this environment. You can review the business directory.</Banner>}
        {notice && <Banner tone="success">{notice}</Banner>}
        {statusUnknown && <Banner tone="info">Invitation status is temporarily unavailable, so admin setup is paused to avoid replacing a link already shared. Refresh to try again.</Banner>}
        {list.error && <Banner tone="danger">{list.error}<Button variant="ghost" onClick={() => void list.refresh()}>Retry</Button></Banner>}

        {report.error && report.data && <Banner tone="info">Usage and scanning alerts could not be refreshed; these are earlier figures.<Button variant="ghost" onClick={() => void report.refresh()}>Retry</Button></Banner>}

        {list.loading && !businesses ? <LoadingState label="Loading businesses…" />
          : view === "business" ? (selected
            ? <BusinessDetail business={selected} report={report} actions={actions} onBack={() => openBusiness(null)}
              onOpenScans={() => { setUsageOpenId(selected.id); setSelectedId(null); window.history.replaceState(null, "", window.location.pathname); setView("usage"); }} />
            : <Banner tone="info">This business is no longer in the directory.<Button variant="ghost" onClick={() => openBusiness(null)}>All businesses</Button></Banner>)
          : view === "email" ? <EmailView status={email} businesses={businesses ?? []} />
          : view === "usage" ? <UsageView businesses={businesses ?? []} report={report} canManageScans openId={usageOpenId} onOpenChange={setUsageOpenId} />
          : view === "overview" ? <OverviewView businesses={businesses ?? []} report={report} attention={attention} statusUnknown={statusUnknown} attentionAction={attentionAction}
              onOpen={business => openBusiness(business.id)} onViewAll={() => setView("businesses")} />
          : <DirectoryView businesses={businesses ?? []} actions={actions} attentionIds={attentionIds} />}
      </main>
    </div>

    <RegisterBusinessDialog open={registering} onOpenChange={setRegistering} onRegistered={() => { setNotice("Business registered. Invite its first admin, then activate it."); setView("businesses"); void list.refresh(true); }} />
    <InitialAdminDialog
      request={adminRequest}
      allowInvite={actions.inviteEnabled}
      allowExisting={actions.assignEnabled}
      onClose={() => setAdminRequest(null)}
      onInvited={() => { setNotice("Invitation created. The business stays in setup until the admin accepts and you activate it."); void list.refresh(true); }}
      onAssigned={() => { setAdminRequest(null); setNotice("Admin assigned. The business remains in setup until you activate it."); void list.refresh(true); }}
    />
    <ConfirmDialog open={activating !== null} onOpenChange={open => { if (!open) setActivating(null); }} title="Activate business"
      description={activating ? `Activate ${activating.name} so its admin can sign in and set up the business.` : undefined} confirmLabel="Activate" tone="default" onConfirm={activate} />
    <ConfirmDialog open={revoking !== null} onOpenChange={open => { if (!open) setRevoking(null); }} title="Revoke invitation"
      description={revoking?.invitation && invitationStatus(revoking.invitation) === "pending" ? `The link sent to ${revoking.invitation.email} will stop working. You can issue a new one afterwards.` : undefined} confirmLabel="Revoke" onConfirm={revoke} />
    <BrandingDialog business={branding} onClose={() => setBranding(null)} onSaved={() => { const name = branding?.name; setBranding(null); setNotice(`Branding saved for ${name}. Its sign-in page now uses it.`); void list.refresh(true); }} />
    <ConfirmDialog open={resolving !== null} onOpenChange={open => { if (!open) setResolving(null); }} title="Resolve interrupted setup"
      description={resolving?.invitation ? `If ${resolving.invitation.email} already created their login, their admin setup is finished. Otherwise the invitation is cancelled and you can issue a new link.` : undefined} confirmLabel="Resolve" tone="default" onConfirm={resolve} />
    {lifecycle && lifecycleDialog && <ConfirmDialog open key={lifecycle.action} onOpenChange={open => { if (!open) setLifecycle(null); }}
      title={lifecycleDialog.title} description={lifecycleDialog.description(lifecycle.business.name)}
      confirmLabel={lifecycleDialog.label} confirmText={lifecycle.action === "purge" ? lifecycle.business.name : undefined} tone={lifecycle.action === "restore" ? "default" : "danger"} onConfirm={confirmLifecycle} />}
  </div>;
}
