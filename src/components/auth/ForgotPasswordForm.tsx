"use client";

import Link from "next/link";
import { Suspense, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { AuthShell } from "@/components/auth/AuthShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/lib/supabase/client";
import { Banner } from "@/components/shared/Banner";
import { RESET_BUSINESS_COOKIE } from "@/features/workspaces/business-address";
import type { LoginBranding } from "@/features/workspaces/branding-model";
import { businessShellProps } from "@/components/auth/business-shell";

function InvalidResetLink() {
  const params = useSearchParams();
  return params.get("error") === "invalid_link" ? <Banner tone="danger">This reset link is invalid or expired. Request a new one below.</Banner> : null;
}

/**
 * Requests a password reset email. `signInHref` is where "Back to login" goes: the business's own
 * address (e.g. /aaha), or the console's /login. `businessAddress` remembers the business for an
 * hour, so a reset link opened in this browser returns to that business's pages.
 */
export function ForgotPasswordForm({ signInHref, businessAddress, branding }: { signInHref?: string; businessAddress?: string; branding?: LoginBranding | null }) {
  const [sent, setSent] = useState(false);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null); setBusy(true);
    try {
      // A reset from the shared page clears any earlier business, so the link never opens another business's pages.
      document.cookie = `${RESET_BUSINESS_COOKIE}=${businessAddress ?? ""}; Path=/auth; Max-Age=${businessAddress ? 3600 : 0}; SameSite=Lax${window.location.protocol === "https:" ? "; Secure" : ""}`;
      // Hubwise sends its own reset email from a business's page or the console; the shared page (no known
      // business), and any page while Hubwise email is not set up, uses the sign-in service's email.
      if (signInHref) {
        const response = await fetch("/api/password-reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: email.trim(), business: businessAddress }) });
        const body = await response.json().catch(() => ({})) as { sent?: boolean; fallback?: boolean };
        if (!response.ok) throw new Error("Unable to send a reset link. Try again.");
        if (body.sent) { setSent(true); return; }
        if (!body.fallback) throw new Error("Unable to send a reset link. Try again.");
      }
      const result = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}/auth/confirm` });
      if (result.error) throw result.error;
      setSent(true);
    } catch (error) { setError(error instanceof Error ? error.message : "Unable to send a reset link. Try again."); }
    finally { setBusy(false); }
  }

  // Without a known business there is no shared business sign-in to return to: each business has its own address.
  const back = (asButton: boolean) => !signInHref
    ? <span className={asButton ? "block text-center text-sm text-muted-foreground" : undefined}>Sign in at your business&apos;s address.</span>
    : asButton
      ? <Button asChild size="lg" className="w-full"><Link href={signInHref}>Back to Login</Link></Button>
      : <Link href={signInHref} className="text-saffron-hover font-medium">Back to login</Link>;

  return (
    <AuthShell
      {...businessShellProps(branding)}
      title={sent ? "Check your inbox" : "Forgot password?"}
      subtitle={sent ? "If an account exists for that email, we've sent a reset link." : "Enter the email associated with your account and we'll send a reset link."}
      footer={signInHref ? <>Remembered it?{" "}{back(false)}</> : back(false)}
    >
      {sent ? back(true) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <Suspense><InvalidResetLink /></Suspense>
          {error && <Banner tone="danger">{error}</Banner>}
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input id="email" type="email" placeholder="you@company.com" required autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} disabled={busy} />
          </div>
          <Button type="submit" size="lg" className="w-full" disabled={busy}>{busy ? "Sending…" : "Send Reset Link"}</Button>
        </form>
      )}
    </AuthShell>
  );
}
