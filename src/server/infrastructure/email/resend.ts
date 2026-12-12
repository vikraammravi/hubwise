import "server-only";
import type { EmailConfig, EmailMessage, EmailResult, ProviderQuota } from "./email";

const RESEND_API = "https://api.resend.com/emails";
const toBase64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

const used = (value: string | null) => value !== null && /^\d{1,9}$/.test(value.trim()) ? Number(value.trim()) : null;
/** The quota Resend reports as used, from its response headers. */
export const resendQuota = (headers: Headers): ProviderQuota | undefined => {
  const quota = { monthUsed: used(headers.get("x-resend-monthly-quota")), dayUsed: used(headers.get("x-resend-daily-quota")) };
  return quota.monthUsed === null && quota.dayUsed === null ? undefined : quota;
};

/** Resend's HTTPS API. The key is sent only to Resend, never logged or returned. */
export async function sendWithResend(config: EmailConfig, message: EmailMessage): Promise<EmailResult> {
  const fail = (reason: Extract<EmailResult, { ok: false }>["reason"]): EmailResult => ({ ok: false, provider: "resend", reason });
  let response: Response;
  try {
    response = await fetch(RESEND_API, {
      method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${config.key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: `${message.fromName} <${config.from}>`, to: [message.to], subject: message.subject.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 200),
        html: message.html, text: message.text, ...(message.replyTo ? { reply_to: message.replyTo } : {}),
        ...(message.attachments?.length ? { attachments: message.attachments.map(file => ({ filename: file.filename, content: toBase64(file.content), content_type: file.contentType })) } : {}),
      }),
    });
  } catch { return fail("service_error"); }
  if (response.status === 401) return fail("key_rejected");
  if (response.status === 403) {
    // Resend answers 403 both for a bad key and for refused sends (e.g. its test sender to another address).
    const body = await response.json().catch(() => ({})) as { name?: unknown };
    return fail(body.name === "invalid_api_key" || body.name === "restricted_api_key" ? "key_rejected" : "rejected");
  }
  if (response.status === 429) return fail("limit_reached");
  if (response.status >= 500) return fail("service_error");
  if (!response.ok) return fail("rejected");
  const quota = resendQuota(response.headers);
  try {
    const body = await response.json() as { id?: unknown };
    return { ok: true, provider: "resend", id: typeof body.id === "string" ? body.id.slice(0, 200) : null, quota };
  } catch { return { ok: true, provider: "resend", id: null, quota }; }
}
