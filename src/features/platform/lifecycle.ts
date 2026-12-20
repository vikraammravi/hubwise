import type { BusinessLifecycleAction } from "./data";
import { businessAddressIsReserved } from "@/features/workspaces/business-address";

/** The business list returns at most this many (server and console share it); beyond it, page on the server. */
export const DIRECTORY_LIMIT = 100;

/**
 * The one lifecycle action a business offers, decided on the server and shown by the console:
 * - still in setup (not activated): "delete" (Cancel setup) — the database still refuses if records exist;
 * - activated: "suspend" when active, "restore" when suspended (Aaha included, like any business).
 */
export function lifecycleActionFor(business: { slug: string; status: string; isolation_ready: boolean }): BusinessLifecycleAction | null {
  // "Cancel setup" never applies to Aaha (it was never in setup here; the database refuses it too).
  if (!business.isolation_ready) return business.status === "provisioning" && !businessAddressIsReserved(business.slug) ? "delete" : null;
  if (business.status === "active") return "suspend";
  if (business.status === "suspended") return "restore";
  return null;
}

/**
 * Whether a business can be deleted with all its data: only once suspended (Aaha included).
 * (A business still in setup is removed with "Cancel setup" instead.)
 */
export function canDeleteBusiness(business: { slug: string; status: string }): boolean {
  return business.status === "suspended";
}

/** Deleting with all data asks for the business name typed back; spacing and letter case do not matter. */
export const deleteConfirmed = (name: string, typed: unknown) =>
  typeof typed === "string" && typed.trim().replace(/\s+/g, " ").toLowerCase() === name.trim().replace(/\s+/g, " ").toLowerCase();
