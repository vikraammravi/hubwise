import { ForgotPasswordForm } from "@/components/auth/ForgotPasswordForm";
import { PLATFORM_SIGN_IN } from "@/features/platform/brand";
import { requireConsole } from "../console-page";

export const dynamic = "force-dynamic";
export const metadata = { title: "Forgot password" };

export default function ConsoleForgotPasswordPage() {
  requireConsole();
  return <ForgotPasswordForm signInHref={PLATFORM_SIGN_IN} />;
}
