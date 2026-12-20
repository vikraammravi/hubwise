import "server-only";
import { renderToBuffer } from "@react-pdf/renderer";
import { createSupabaseServer } from "@/lib/supabase/server";
import { createSupabaseAdmin } from "@/lib/supabase/admin";
import { hasSameOrigin, linkOrigin } from "@/lib/request-origin";
import { formatDate, formatMoney } from "@/lib/format";
import { loadSessionProfile } from "@/features/workspaces/session";
import { businessBranding, invoiceContact } from "@/features/workspaces/branding-model";
import { businessRolePath } from "@/features/workspaces/business-routes";
import { expectedBusinessHeader, businessWorkspacesEnabled, selectedBusiness } from "@/features/workspaces/context";
import { loadInvoicePdf } from "@/server/business/billing/pdf-data";
import { InvoicePdfDocument } from "@/server/business/billing/InvoicePdfDocument";
import { deliverEmail } from "@/server/notifications/deliver";
import { absoluteLogo, emailTemplateFor, invoiceSentEmail } from "@/server/notifications/templates";

const headers = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Why branch managers did not all get the invoice by email. The invoice itself is sent either way.
 * daily_cap: today's email limit was reached; partial/failed: the email service refused or could not be reached.
 */
export type InvoiceEmailIssue = "not_configured" | "no_recipients" | "daily_cap" | "partial" | "failed" | null;

import type { Business } from "@/features/workspaces/context";
type Database = Awaited<ReturnType<typeof createSupabaseServer>>;

/** Active branch managers of the invoice's branch, in this business only. */
async function branchManagerEmails(admin: ReturnType<typeof createSupabaseAdmin>, businessId: string, locationId: string) {
  const { data: members, error } = await admin.from("business_memberships").select("user_id").eq("business_id", businessId).eq("location_id", locationId).eq("role", "BRANCH_MANAGER").eq("status", "active");
  if (error) throw new Error("Branch managers could not be loaded.");
  const ids = (members ?? []).map(member => member.user_id as string);
  if (!ids.length) return [];
  const { data: profiles, error: profileError } = await admin.from("profiles").select("email,status").in("id", ids);
  if (profileError) throw new Error("Branch managers could not be loaded.");
  return [...new Set((profiles ?? []).filter(profile => profile.status === "active" && typeof profile.email === "string").map(profile => (profile.email as string).trim()))];
}

/** Emails the sent invoice, with its PDF, to each branch manager separately. */
async function emailBranchManagers(db: Database, business: Business, invoiceId: string, locationId: string, origin: string): Promise<{ emailed: number; emailIssue: InvoiceEmailIssue }> {
  const admin = createSupabaseAdmin();
  const recipients = await branchManagerEmails(admin, business.id, locationId);
  if (!recipients.length) return { emailed: 0, emailIssue: "no_recipients" };
  const invoice = await loadInvoicePdf(db, "combined", invoiceId);
  const pdf = new Uint8Array(await renderToBuffer(InvoicePdfDocument({ invoice })));
  const branding = businessBranding(business);
  const brand = { name: branding.name, accent: branding.accent, logoUrl: absoluteLogo(branding.logoUrl, origin) };
  const content = invoiceSentEmail(brand, {
    number: invoice.number, branchName: invoice.branch.name, total: formatMoney(invoice.total),
    period: invoice.period ? `${formatDate(invoice.period.from)} – ${formatDate(invoice.period.to)}` : null,
    viewUrl: `${origin}${businessRolePath(business.slug, `/branch/invoices/weekly/${invoiceId}`)}`,
  }, await emailTemplateFor("invoice_sent", business.id, admin));
  // One email per manager, sent together so a slow provider cannot hold the request past its time limit.
  const results = await Promise.all(recipients.map(to => deliverEmail({ kind: "invoice_sent", businessId: business.id, message: {
    to, fromName: brand.name, replyTo: invoiceContact(business.settings).email, ...content,
    attachments: [{ filename: `${invoice.number}.pdf`, content: pdf, contentType: "application/pdf" }],
  } }, admin)));
  const emailed = results.filter(result => result.ok).length;
  if (emailed === recipients.length) return { emailed, emailIssue: null };
  const reasons = new Set(results.flatMap(result => result.ok ? [] : [result.reason]));
  return { emailed, emailIssue: reasons.has("not_configured") ? "not_configured" : reasons.has("daily_cap") ? "daily_cap" : emailed ? "partial" : "failed" };
}

/**
 * POST /api/invoices/combined/<id>/send — an admin sends a combined invoice to its branch. When this
 * sends a new version, the branch's managers get it by email with the PDF. A failed email never undoes
 * the send: the reply says { sentAt, emailed, emailIssue }.
 */
export async function POST(request: Request, { params }: { params: Promise<{ kind: string; id: string }> }) {
  const { kind, id } = await params;
  if (kind !== "combined" || !UUID.test(id)) return reply({ error: "Invalid invoice." }, 400);
  if (!hasSameOrigin(request)) return reply({ error: "Request not allowed." }, 403);
  if (businessWorkspacesEnabled()) {
    try { selectedBusiness(request.headers.get("cookie") ?? ""); }
    catch { return reply({ error: "Invalid workspace selection." }, 400); }
  }
  const db = await createSupabaseServer();
  const { data: { user }, error: authError } = await db.auth.getUser();
  if (authError || !user) return reply({ error: "Please sign in again." }, 401);
  const { profile, business, error: profileError } = await loadSessionProfile(db, user.id);
  if (profileError || !profile || profile.status !== "active" || profile.role !== "CENTRAL_ADMIN") return reply({ error: "Only an active admin can send invoices." }, 403);

  // A tab still showing another business must not send this one's invoice.
  const expected = expectedBusinessHeader(request.headers);
  if (business && expected && expected !== business.id) return reply({ error: "Workspace changed. Reload before continuing." }, 409);
  let lookup = db.from("weekly_invoices").select("location_id").eq("id", id);
  if (business) lookup = lookup.eq("business_id", business.id);
  const before = await lookup.maybeSingle();
  if (before.error || !before.data) return reply({ error: "Invoice not found." }, 404);
  // The database says whether this call sent the version (read under its locks), so two overlapping
  // sends email the managers once.
  const sent = await db.rpc("send_weekly_invoice_reporting", { p_invoice_id: id });
  if (sent.error) return reply({ error: sent.error.message }, 409);
  const outcome = sent.data as { sent_at?: unknown; published?: unknown } | null;
  const sentAt = typeof outcome?.sent_at === "string" ? outcome.sent_at : "";
  if (outcome?.published !== true) return reply({ sentAt, emailed: 0, emailIssue: null });
  // Without business workspaces there is no business to send from: the invoice is sent in the app only.
  if (!business) return reply({ sentAt, emailed: 0, emailIssue: "not_configured" satisfies InvoiceEmailIssue });
  const origin = linkOrigin(request);
  if (!origin) return reply({ sentAt, emailed: 0, emailIssue: "not_configured" satisfies InvoiceEmailIssue });
  try {
    return reply({ sentAt, ...await emailBranchManagers(db, business, id, before.data.location_id as string, origin) });
  } catch {
    console.error("Invoice email failed");
    return reply({ sentAt, emailed: 0, emailIssue: "failed" satisfies InvoiceEmailIssue });
  }
}
