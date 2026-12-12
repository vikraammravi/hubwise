import { SetPasswordForm } from "@/components/auth/SetPasswordForm";
import { businessLoginBranding, businessPage } from "../business-page";

export const metadata = { title: "Set your password" };

export default async function BusinessSetPasswordPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ flow?: string | string[] }> }) {
  const { flow } = await searchParams;
  const { slug, entry, address } = await businessPage(params, "set-password", flow === "reset" ? "?flow=reset" : "");
  return <SetPasswordForm signInPath={entry} forgotHref={`${entry}/forgot-password`} businessAddress={address} branding={await businessLoginBranding(slug)} />;
}
