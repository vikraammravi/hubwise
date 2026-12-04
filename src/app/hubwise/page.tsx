import { LoginForm } from "@/components/auth/LoginForm";
import { requireConsole } from "./console-page";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in" };

export default function ConsoleSignInPage() {
  requireConsole();
  return <LoginForm platform />;
}
