import { SetPasswordForm } from "@/components/auth/SetPasswordForm";

export const metadata = { title: "Set your password" };

/**
 * Business app fallback when a reset cannot be traced to one business: there is no shared business sign-in
 * (/login is not found), so it confirms in place. The console uses /hubwise/set-password.
 */
export default function SetPasswordPage() {
  return <SetPasswordForm forgotHref="/forgot-password" />;
}
