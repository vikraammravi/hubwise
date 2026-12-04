import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServer } from "@/lib/supabase/server";
import { platformDeployment } from "@/lib/app-surface";
import { platformAuthPath } from "@/features/platform/brand";
import { loadSessionProfile } from "@/features/workspaces/session";
import { businessWorkspacesEnabled } from "@/features/workspaces/context";
import { businessAuthPath, businessSlugFromAddress, RESET_BUSINESS_COOKIE } from "@/features/workspaces/business-address";

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const tokenHash = url.searchParams.get("token_hash");
  const code = url.searchParams.get("code");
  const session = await createSupabaseServer();
  // Only recovery links are accepted; destinations are fixed to this app.
  const result = tokenHash && url.searchParams.get("type") === "recovery"
    ? await session.auth.verifyOtp({token_hash:tokenHash,type:"recovery"})
    : code ? await session.auth.exchangeCodeForSession(code) : null;
  const verified = !!result && !result.error;
  // The business's own pages when it is known: the one the reset was requested from in this browser, else the
  // account's business. Otherwise the shared pages, which forward to the domain's own business if it has one.
  let slug: string | null = null;
  if (!platformDeployment() && businessWorkspacesEnabled()) {
    slug = businessSlugFromAddress(request.cookies.get(RESET_BUSINESS_COOKIE)?.value ?? "");
    if (!slug && verified && result.data.user) slug = (await loadSessionProfile(session, result.data.user.id)).business?.slug ?? null;
  }
  const onConsole = platformDeployment();
  const path = verified
    ? `${onConsole ? platformAuthPath("set-password") : (slug && businessAuthPath(slug, "set-password")) || "/set-password"}?flow=reset`
    : `${onConsole ? platformAuthPath("forgot-password") : (slug && businessAuthPath(slug, "forgot-password")) || "/forgot-password"}?error=invalid_link`;
  const response = NextResponse.redirect(new URL(path,url.origin));
  response.cookies.set(RESET_BUSINESS_COOKIE, "", { path: "/auth", maxAge: 0 });
  response.headers.set("Cache-Control","no-store");
  response.headers.set("Referrer-Policy","no-referrer");
  return response;
}
