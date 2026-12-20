/**
 * Email templates: the words of each email Hubwise sends, editable in the console. One template per kind
 * can be saved as the default for every business (and the console), and a business can have its own.
 * The layout, links and attachments are fixed; only the text changes. Shared by the console preview and
 * the server that sends, so what the preview shows is what is sent.
 */

export type EmailTemplateKind = "password_reset" | "password_changed" | "invoice_sent";
export const EMAIL_TEMPLATE_KINDS: EmailTemplateKind[] = ["password_reset", "password_changed", "invoice_sent"];
export type EmailTemplateContent = { subject: string; heading: string; body: string; button: string; footer: string };
export type EmailTemplateField = keyof EmailTemplateContent;
export const EMAIL_TEMPLATE_FIELDS: EmailTemplateField[] = ["subject", "heading", "body", "button", "footer"];
/** Who an email is from: a business in its own branding, or the Hubwise console. */
export type EmailBrand = { name: string; accent: string | null; logoUrl: string | null };
export type RenderedEmail = { subject: string; html: string; text: string };

export const EMAIL_TEMPLATE_LIMITS: Record<EmailTemplateField, number> = { subject: 150, heading: 150, body: 2000, button: 40, footer: 400 };

type Placeholder = { key: string; label: string; example: string };
const BUSINESS: Placeholder = { key: "business", label: "Business name", example: "Aaha" };

export const EMAIL_TEMPLATE_INFO: Record<EmailTemplateKind, { label: string; description: string; placeholders: Placeholder[] }> = {
  password_reset: { label: "Forgot password", description: "Sent when someone asks to reset their password. The button opens a link that works once.",
    placeholders: [BUSINESS, { key: "minutes", label: "Minutes the link works", example: "60" }] },
  password_changed: { label: "Password changed", description: "Sent after a password is changed, as a security notice. The button opens sign-in.",
    placeholders: [BUSINESS, { key: "devices", label: "What happened to other devices", example: "Other devices were signed out." }] },
  invoice_sent: { label: "Invoice sent", description: "Sent with an invoice to a branch. The invoice PDF is attached and the button opens it.",
    placeholders: [BUSINESS, { key: "branch", label: "Branch name", example: "Oshawa" }, { key: "invoice_number", label: "Invoice number", example: "INV-2026-0042" },
      { key: "period", label: "Invoice period (with “for”, or empty)", example: "for Nov 24 – Nov 30, 2026" }, { key: "total", label: "Invoice total", example: "CA$1,284.50" }] },
};

/** The built-in words, used until a template is saved. */
export const DEFAULT_EMAIL_TEMPLATES: Record<EmailTemplateKind, EmailTemplateContent> = {
  password_reset: {
    subject: "Reset your {business} password",
    heading: "Reset your password",
    body: "We received a request to reset the password for your {business} account.\nThe link works once and expires in {minutes} minutes.",
    button: "Choose a new password",
    footer: "If you did not ask for this, ignore this email. Your password stays the same.",
  },
  password_changed: {
    subject: "Your {business} password was changed",
    heading: "Your password was changed",
    body: "The password for your {business} account was just changed. {devices}",
    button: "Sign in",
    footer: "If you did not change it, reset your password now and tell your administrator.",
  },
  invoice_sent: {
    subject: "Invoice {invoice_number} from {business}",
    heading: "New invoice for {branch}",
    body: "{business} sent an invoice to {branch}.\nInvoice {invoice_number} {period}, total {total}.\nThe invoice is attached as a PDF.",
    button: "View invoice",
    footer: "Questions about this invoice? Reply to this email.",
  },
};

export const exampleValues = (kind: EmailTemplateKind, business = BUSINESS.example) =>
  Object.fromEntries(EMAIL_TEMPLATE_INFO[kind].placeholders.map(entry => [entry.key, entry.key === "business" ? business : entry.example]));

const PLACEHOLDER = /\{([a-z_]+)\}/g;

/** What is wrong with a template, field by field; empty when it can be saved. */
export function emailTemplateProblems(kind: EmailTemplateKind, content: EmailTemplateContent): Partial<Record<EmailTemplateField, string>> {
  const known = new Set(EMAIL_TEMPLATE_INFO[kind].placeholders.map(entry => entry.key));
  const problems: Partial<Record<EmailTemplateField, string>> = {};
  for (const field of EMAIL_TEMPLATE_FIELDS) {
    const value = content[field];
    if (typeof value !== "string" || !value.trim()) { if (field !== "footer") problems[field] = "Enter some text."; continue; }
    if (value.length > EMAIL_TEMPLATE_LIMITS[field]) { problems[field] = `Keep it to ${EMAIL_TEMPLATE_LIMITS[field]} characters.`; continue; }
    if (field !== "body" && /[\r\n]/.test(value)) { problems[field] = "Keep it on one line."; continue; }
    const unknown = [...value.matchAll(PLACEHOLDER)].map(match => match[1]).find(key => !known.has(key));
    if (unknown) problems[field] = `{${unknown}} is not available in this email.`;
  }
  return problems;
}

/** A template as stored or sent: the trimmed fields, or null when one is missing or invalid. */
export function parseEmailTemplate(kind: EmailTemplateKind, value: unknown): EmailTemplateContent | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const content = Object.fromEntries(EMAIL_TEMPLATE_FIELDS.map(field => [field, typeof record[field] === "string" ? (record[field] as string).trim().replace(/\r\n?/g, "\n") : ""])) as EmailTemplateContent;
  return Object.keys(emailTemplateProblems(kind, content)).length ? null : content;
}
export const isEmailTemplateKind = (value: unknown): value is EmailTemplateKind => typeof value === "string" && (EMAIL_TEMPLATE_KINDS as string[]).includes(value);

/** Puts the values in; an optional value left empty leaves no stray space before punctuation. */
export function fillTemplate(text: string, values: Record<string, string>) {
  return text.replace(PLACEHOLDER, (match, key: string) => key in values ? values[key] : match)
    .replace(/[ \t]+([,.;:!?])/g, "$1").replace(/[ \t]{2,}/g, " ").trim();
}

const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
const accentOf = (brand: EmailBrand) => brand.accent && /^#[0-9a-f]{6}$/i.test(brand.accent) ? brand.accent : "#0f766e";

/** The email as sent: the business's branding around the template's words, with the values filled in (as text, never HTML). No button when there is no trusted link. */
export function renderEmail(brand: EmailBrand, content: EmailTemplateContent, values: Record<string, string>, buttonUrl: string | null): RenderedEmail {
  const fill = (text: string) => fillTemplate(text, { ...values, business: brand.name });
  const subject = fill(content.subject), heading = fill(content.heading), button = fill(content.button), footer = content.footer ? fill(content.footer) : "";
  const paragraphs = content.body.split(/\n+/).map(fill).filter(Boolean);
  const accent = accentOf(brand);
  const logo = brand.logoUrl ? `<img src="${escape(brand.logoUrl)}" alt="${escape(brand.name)}" height="40" style="display:block;max-height:40px;margin:0 0 16px">` : `<div style="font-size:18px;font-weight:700;color:${accent};margin:0 0 16px">${escape(brand.name)}</div>`;
  const html = `<!doctype html><html><body style="margin:0;background:#f5f5f4;font-family:Arial,Helvetica,sans-serif;color:#1c1917">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:12px;border-top:4px solid ${accent}"><tr><td style="padding:28px">
${logo}<h1 style="font-size:20px;margin:0 0 12px">${escape(heading)}</h1>
${paragraphs.map(paragraph => `<p style="font-size:15px;line-height:1.5;margin:0 0 12px">${escape(paragraph)}</p>`).join("\n")}
${buttonUrl ? `<p style="margin:24px 0"><a href="${escape(buttonUrl)}" style="background:${accent};color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600;display:inline-block">${escape(button)}</a></p>` : ""}${footer ? `<p style="font-size:12px;color:#78716c;line-height:1.5;margin:24px 0 0">${escape(footer)}</p>` : ""}
</td></tr></table></td></tr></table></body></html>`;
  const text = [heading, "", ...paragraphs, ...(buttonUrl ? [`${button}: ${buttonUrl}`] : []), ...(footer ? ["", footer] : [])].join("\n");
  return { subject, html, text };
}
