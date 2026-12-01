import { invitationStatus, type PlatformBusiness } from "./data";
import { businessScanWarning, type BusinessScans } from "./scan-health";
import { SETUP_LABELS, SETUP_STEPS, scanShare, setupProgress, type BusinessUsage } from "./usage-model";

export type HealthLevel = "good" | "watch" | "risk" | "paused";
export type BusinessHealth = { level: HealthLevel; label: string; reasons: string[] };

export const HEALTH_LABEL: Record<HealthLevel, string> = { good: "Healthy", watch: "Watch", risk: "At risk", paused: "Paused" };
const DAY = 86400000;

/**
 * A traffic light for one business, with plain-language reasons. Rules, most serious first:
 * - Suspended: paused (no score).
 * - In setup: at risk once a week has passed without an admin; otherwise watch while setup continues.
 * - Active: at risk with no activity for 14 days or nobody signed in for 30 days; watch with no activity
 *   for 3 days, nobody signed in this week, unfinished setup, AI scans at 80% of the allowance, or two scans failing in a row.
 */
export function businessHealth(business: Pick<PlatformBusiness, "status" | "created_at" | "owner_assigned" | "invitation">, usage: BusinessUsage | undefined, now: number, scans?: BusinessScans): BusinessHealth {
  // Rounded like lastSeen() so "No activity for N days" matches "Last activity N days ago".
  const days = (value: string | null | undefined) => value ? Math.round((now - Date.parse(value)) / DAY) : null;
  if (business.status === "suspended") return { level: "paused", label: HEALTH_LABEL.paused, reasons: ["Access is suspended"] };

  if (business.status === "provisioning") {
    const age = days(business.created_at) ?? 0;
    if (business.owner_assigned) return { level: "watch", label: HEALTH_LABEL.watch, reasons: ["Admin ready: activate the business"] };
    const invite = invitationStatus(business.invitation, now);
    // Say what is actually outstanding, so the next step is clear.
    const next = invite === "pending" ? "Invitation sent: waiting for the admin to accept"
      : invite === "review" ? "Invitation interrupted: resolve it"
      : invite === "expired" ? "Invitation expired: send a new one"
      : "No admin yet: invite one";
    if (age >= 7) return { level: "risk", label: HEALTH_LABEL.risk, reasons: [`No admin ${age} days after registration`, next] };
    return { level: "watch", label: HEALTH_LABEL.watch, reasons: [next] };
  }

  if (!usage) return { level: "watch", label: HEALTH_LABEL.watch, reasons: ["Usage not available"] };
  const risk: string[] = [];
  const watch: string[] = [];
  const idle = days(usage.lastActivityAt);
  // A business registered in the last week gets time to start before it is flagged.
  const fresh = (days(business.created_at) ?? 0) < 7;
  if (idle === null) (fresh ? watch : risk).push("No activity yet");
  else if (idle >= 14) risk.push(`No activity for ${idle} days`);
  else if (idle >= 3) watch.push(`No activity for ${idle} days`);
  if (usage.people.active30d === 0) (fresh ? watch : risk).push(fresh ? "Nobody has signed in yet" : "Nobody signed in for 30 days");
  else if (usage.people.active7d === 0) watch.push("Nobody signed in this week");
  const missing = SETUP_STEPS.filter(step => !usage.setup[step]);
  if (missing.length) watch.push(`Setup ${setupProgress(usage).done}/${SETUP_STEPS.length}: next ${SETUP_LABELS[missing[0]].toLowerCase()}`);
  if (usage.aiScan.enabled && usage.aiScan.monthlyLimit > 0 && scanShare(usage.aiScan) >= 0.8) watch.push(`AI scans at ${usage.aiScan.thisMonth}/${usage.aiScan.monthlyLimit} this month`);

  const scanWarning = usage.aiScan.enabled ? businessScanWarning(scans) : null;
  if (scanWarning) watch.push(scanWarning);

  if (risk.length) return { level: "risk", label: HEALTH_LABEL.risk, reasons: [...risk, ...watch] };
  if (watch.length) return { level: "watch", label: HEALTH_LABEL.watch, reasons: watch };
  return { level: "good", label: HEALTH_LABEL.good, reasons: ["Active and set up"] };
}

const LEVEL_ORDER: Record<HealthLevel, number> = { risk: 0, watch: 1, good: 2, paused: 3 };
/** Most serious first; ties keep name order. */
export function byHealth<T extends { health: BusinessHealth; name: string }>(a: T, b: T) {
  return LEVEL_ORDER[a.health.level] - LEVEL_ORDER[b.health.level] || a.name.localeCompare(b.name);
}
