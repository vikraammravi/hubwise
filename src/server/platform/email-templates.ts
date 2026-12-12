import "server-only";
import { hasSameOrigin } from "@/lib/request-origin";
import { validBusinessId } from "@/features/platform/email-model";
import { EMAIL_TEMPLATE_KINDS, emailTemplateProblems, isEmailTemplateKind, parseEmailTemplate, type EmailTemplateContent, type EmailTemplateKind } from "@/features/platform/email-templates";
import { PlatformAccessError, platformSession } from "./access";

type Session = Awaited<ReturnType<typeof platformSession>>;
const headers = { "Cache-Control": "private, no-store" };

/** One kind of email for the chosen scope: its own saved words, and the default it falls back to (for a business). */
export type EmailTemplateEntry = { kind: EmailTemplateKind; own: EmailTemplateContent | null; shared: EmailTemplateContent | null; updatedAt: string | null };

function failure(error: unknown) {
  if (error instanceof PlatformAccessError) return Response.json({ error: error.message }, { status: error.status, headers });
  return Response.json({ error: "Unable to manage email templates. Apply the email templates migration first." }, { status: 503, headers });
}
function businessOf(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (!validBusinessId(value)) throw new PlatformAccessError("Invalid business.", 400);
  return value;
}
async function readJson(request: Request): Promise<Record<string, unknown>> {
  if (!hasSameOrigin(request)) throw new PlatformAccessError("Request not allowed.", 403);
  const raw = await request.text();
  if (raw.length > 8192) throw new PlatformAccessError("The template is too long.", 413);
  try { const body: unknown = raw ? JSON.parse(raw) : {}; if (body && typeof body === "object" && !Array.isArray(body)) return body as Record<string, unknown>; } catch { /* below */ }
  throw new PlatformAccessError("Invalid request.", 400);
}
const rpcFailure = (error: { code?: string }) => error.code === "42501" ? new PlatformAccessError("Platform access is required.", 403)
  : error.code === "P0002" ? new PlatformAccessError("Business not found.", 404)
  : error.code === "23514" ? new PlatformAccessError("A field is empty or too long.", 400)
  : error.code === "23505" ? new PlatformAccessError("This template was just saved elsewhere. Reload to continue.", 409)
  : new PlatformAccessError("Unable to save the template.", 503);

async function entries(session: Session, business: string | null): Promise<EmailTemplateEntry[]> {
  let query = session.from("email_templates").select("business_id,kind,subject,heading,body,button,footer,updated_at");
  query = business ? query.or(`business_id.is.null,business_id.eq.${business}`) : query.is("business_id", null);
  const { data, error } = await query;
  if (error) throw new PlatformAccessError("Unable to read the email templates. Apply the email templates migration first.", 503);
  const rows = (data ?? []) as { business_id: string | null; kind: string; updated_at: string }[];
  return EMAIL_TEMPLATE_KINDS.map(kind => {
    const own = rows.find(row => row.kind === kind && row.business_id === business);
    const shared = business ? rows.find(row => row.kind === kind && row.business_id === null) : undefined;
    return { kind, own: parseEmailTemplate(kind, own), shared: parseEmailTemplate(kind, shared), updatedAt: own?.updated_at ?? null };
  });
}

/** GET ?business=<id>: the templates of a business (with the default each falls back to), or the defaults without one. */
export async function getEmailTemplates(request: Request) {
  try {
    const session = await platformSession();
    const business = businessOf(new URL(request.url).searchParams.get("business"));
    return Response.json({ templates: await entries(session, business) }, { headers });
  } catch (error) { return failure(error); }
}

/** POST { businessId?, kind, subject, heading, body, button, footer }: saves the words after the same checks the editor shows. */
export async function saveEmailTemplate(request: Request) {
  try {
    const body = await readJson(request);
    const session = await platformSession();
    const business = businessOf(body.businessId);
    if (!isEmailTemplateKind(body.kind)) throw new PlatformAccessError("Choose an email.", 400);
    const content = parseEmailTemplate(body.kind, body);
    if (!content) {
      const field = Object.entries(emailTemplateProblems(body.kind, { subject: String(body.subject ?? ""), heading: String(body.heading ?? ""), body: String(body.body ?? ""), button: String(body.button ?? ""), footer: String(body.footer ?? "") }))[0];
      throw new PlatformAccessError(field ? `${field[0][0].toUpperCase()}${field[0].slice(1)}: ${field[1]}` : "Check the template.", 400);
    }
    const { error } = await session.rpc("platform_save_email_template", { p_business_id: business, p_kind: body.kind, p_subject: content.subject,
      p_heading: content.heading, p_body: content.body, p_button: content.button, p_footer: content.footer });
    if (error) throw rpcFailure(error);
    return Response.json({ templates: await entries(session, business) }, { headers });
  } catch (error) { return failure(error); }
}

/** DELETE { businessId?, kind }: back to the default (a business) or the built-in words (the default). */
export async function resetEmailTemplate(request: Request) {
  try {
    const body = await readJson(request);
    const session = await platformSession();
    const business = businessOf(body.businessId);
    if (!isEmailTemplateKind(body.kind)) throw new PlatformAccessError("Choose an email.", 400);
    const { error } = await session.rpc("platform_reset_email_template", { p_business_id: business, p_kind: body.kind });
    if (error) throw rpcFailure(error);
    return Response.json({ templates: await entries(session, business) }, { headers });
  } catch (error) { return failure(error); }
}
