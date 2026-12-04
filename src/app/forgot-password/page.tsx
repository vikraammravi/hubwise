import { ForgotPasswordForm } from "@/components/auth/ForgotPasswordForm";

export const metadata = { title: "Forgot password" };

/** Business app fallback when the business is not known; the console uses /hubwise/forgot-password. */
export default function ForgotPasswordPage() {
  return <ForgotPasswordForm />;
}
