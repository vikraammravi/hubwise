import "server-only";
import { notFound } from "next/navigation";
import { platformDeployment } from "@/lib/app-surface";

/** The console's sign-in pages exist only on the console deployment. */
export function requireConsole() {
  if (!platformDeployment()) notFound();
}
