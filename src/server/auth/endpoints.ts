import "server-only";
import { after } from "next/server";
import { platformDeployment } from "@/lib/app-surface";
import { hasSameOrigin, linkOrigin } from "@/lib/request-origin";
import { completeReset, passwordResetEmailReady, requestReset, type ResetScope } from "./password-reset";

const headers = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers });

/** The console resets console accounts; the business app resets accounts of the business named in the request. */
function scopeOf(business: unknown): ResetScope | null {
  if (platformDeployment()) return "platform";
  return typeof business === "string" && business.length <= 63 ? { business } : null;
}
async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  if (!hasSameOrigin(request) || !(request.headers.get("content-type") ?? "").startsWith("application/json")) return null;
  try {
    const text = await request.text();
    if (text.length > 4096) return null;
    const body: unknown = JSON.parse(text);
    return body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : null;
  } catch { return null; }
}
/** Set by Vercel from the connection; a client-sent X-Forwarded-For is not trusted. */
const clientAddress = (request: Request) => request.headers.get("x-real-ip")?.trim() || null;

/**
 * POST { email, business? } → always { sent: true }, whether or not the account exists; the lookup and
 * email run after the reply, so timing says nothing either. { fallback: true } while Hubwise email is not
 * set up: the page then uses the sign-in service's own reset email.
 */
export async function requestPasswordReset(request: Request) {
  const body = await readBody(request);
  const scope = scopeOf(body?.business);
  if (!body || !scope || typeof body.email !== "string" || body.email.length > 254) return reply({ error: "Request not allowed." }, 400);
  if (!await passwordResetEmailReady()) return reply({ fallback: true });
  const origin = linkOrigin(request);
  if (!origin) return reply({ fallback: true });
  const input = { email: body.email, scope, origin, clientAddress: clientAddress(request) };
  after(() => requestReset(input).catch(() => console.error("Password reset request failed")));
  return reply({ sent: true });
}

/** POST { token, password, business? } → { signInPath, signedOutElsewhere } once the password is saved; { error, code: "invalid_link" } when the link cannot be used. */
export async function completePasswordReset(request: Request) {
  const body = await readBody(request);
  const scope = scopeOf(body?.business);
  if (!body || !scope || typeof body.token !== "string" || typeof body.password !== "string") return reply({ error: "Request not allowed." }, 400);
  try {
    const result = await completeReset({ token: body.token, password: body.password, scope, origin: linkOrigin(request) });
    return result.ok ? reply({ signInPath: result.signInPath, signedOutElsewhere: result.signedOutElsewhere })
      : reply({ error: result.error, ...(result.code ? { code: result.code } : {}) }, result.status);
  } catch {
    console.error("Password reset completion failed");
    return reply({ error: "Unable to save the new password. Try again." }, 503);
  }
}
