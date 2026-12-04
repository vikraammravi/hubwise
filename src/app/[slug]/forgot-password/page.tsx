import { ForgotPasswordForm } from "@/components/auth/ForgotPasswordForm";
import { businessLoginBranding, businessPage } from "../business-page";

export const metadata = { title: "Forgot password" };

export default async function BusinessForgotPasswordPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug, entry, address } = await businessPage(params, "forgot-password");
  return <ForgotPasswordForm signInHref={entry} businessAddress={address} branding={await businessLoginBranding(slug)} />;
}
