import "server-only";
import { createSupabaseAdmin } from "@/lib/supabase/admin";
import { DEFAULT_EMAIL_TEMPLATES, parseEmailTemplate, renderEmail, type EmailBrand, type EmailTemplateContent, type EmailTemplateKind, type RenderedEmail } from "@/features/platform/email-templates";

export type { EmailBrand, RenderedEmail };
export const HUBWISE_BRAND: EmailBrand = { name: "Hubwise", accent: "#0f766e", logoUrl: null };
type Admin = ReturnType<typeof createSupabaseAdmin>;

/** Site-path logos become absolute on the app's origin; only https images are used in emails. */
export function absoluteLogo(logoUrl: string | null, origin: string) {
  if (!logoUrl) return null;
  try {
    const url = new URL(logoUrl, origin);
    return url.protocol === "https:" ? url.toString() : null;
  } catch { return null; }
}

/**
 * The words for an email: the business's own template, else the default saved for everyone, else the
 * built-in one. A template that cannot be read (or no longer passes the checks) never stops an email.
 */
export async function emailTemplateFor(kind: EmailTemplateKind, businessId: string | null, admin: Admin = createSupabaseAdmin()): Promise<EmailTemplateContent> {
  try {
    const { data, error } = await admin.from("email_templates").select("business_id,subject,heading,body,button,footer").eq("kind", kind);
    if (!error && Array.isArray(data)) {
      const own = businessId ? data.find(row => row.business_id === businessId) : undefined;
      const shared = data.find(row => row.business_id === null);
      const chosen = parseEmailTemplate(kind, own) ?? parseEmailTemplate(kind, shared);
      if (chosen) return chosen;
    }
  } catch { /* the built-in words below */ }
  return DEFAULT_EMAIL_TEMPLATES[kind];
}

export function passwordResetEmail(brand: EmailBrand, link: string, minutes: number, template = DEFAULT_EMAIL_TEMPLATES.password_reset): RenderedEmail {
  return renderEmail(brand, template, { minutes: String(minutes) }, link);
}

export function passwordChangedEmail(brand: EmailBrand, signInUrl: string | null, signedOutElsewhere = true, template = DEFAULT_EMAIL_TEMPLATES.password_changed): RenderedEmail {
  const devices = signedOutElsewhere ? "Other devices were signed out." : "Other devices may stay signed in until they sign out.";
  return renderEmail(brand, template, { devices }, signInUrl);
}

export type InvoiceEmailDetails = { number: string; branchName: string; period: string | null; total: string; viewUrl: string };
export function invoiceSentEmail(brand: EmailBrand, invoice: InvoiceEmailDetails, template = DEFAULT_EMAIL_TEMPLATES.invoice_sent): RenderedEmail {
  return renderEmail(brand, template, { branch: invoice.branchName, invoice_number: invoice.number, period: invoice.period ? `for ${invoice.period}` : "", total: invoice.total }, invoice.viewUrl);
}
