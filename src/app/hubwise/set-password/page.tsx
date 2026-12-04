import { SetPasswordForm } from "@/components/auth/SetPasswordForm";
import { PLATFORM_SIGN_IN, platformAuthPath } from "@/features/platform/brand";
import { requireConsole } from "../console-page";

export const dynamic = "force-dynamic";
export const metadata = { title: "Set your password" };

export default function ConsoleSetPasswordPage() {
  requireConsole();
  return <SetPasswordForm signInPath={PLATFORM_SIGN_IN} forgotHref={platformAuthPath("forgot-password")} />;
}
