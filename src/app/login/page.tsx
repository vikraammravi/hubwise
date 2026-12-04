import { LoginForm } from "@/components/auth/LoginForm";

export const metadata = { title: "Sign in", description: "Sign in to your workspace" };

/** Business app only, for /login?next=… continuations. A bare /login is not found; each business signs in at its own address. */
export default function LoginPage() {
  return <LoginForm />;
}
