import type { BusinessLifecycleAction } from "./data";

/** The business list returns at most this many (server and console share it); beyond it, page on the server. */
export const DIRECTORY_LIMIT = 100;

/**
 * The one lifecycle action a business offers, decided on the server and shown by the console:
 * - still in setup (not activated): "delete" (Cancel setup) — the database still refuses if records exist;
 * - activated: "suspend" when active, "restore" when suspended;
 * - the founding business (Ahaa) is protected from both.
 */
export function lifecycleActionFor(business: { slug: string; status: string; isolation_ready: boolean }): BusinessLifecycleAction | null {
  if (["ahaa", "aaha"].includes(business.slug)) return null;
  if (!business.isolation_ready) return business.status === "provisioning" ? "delete" : null;
  if (business.status === "active") return "suspend";
  if (business.status === "suspended") return "restore";
  return null;
}
