/** One business's activity timeline for the console, built from platform_business_activity(). */
export type ActivityEvent = {
  at: string; actor: string | null; type: string; operation: "INSERT" | "UPDATE" | "DELETE";
  statusFrom: string | null; statusTo: string | null; changed: string[];
  role: string | null; memberStatus: string | null; member: string | null;
};
export type ActivityLine = { at: string; title: string; detail: string | null; actor: string | null; tone: "neutral" | "good" | "warn" };

const text = (value: unknown) => typeof value === "string" && value ? value : null;
const ROLE: Record<string, string> = { CENTRAL_ADMIN: "admin", BRANCH_MANAGER: "branch manager", BRANCH_EMPLOYEE: "branch employee" };
const FIELD: Record<string, string> = {
  name: "Name", slug: "Address", isolation_ready: "Workspace readiness",
  "settings.branding": "Branding", "settings.invoice_contact": "Invoice details", "settings.ai_scan": "AI scanning",
};

export function parseActivity(value: unknown): ActivityEvent[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(item => {
    const row = item && typeof item === "object" && !Array.isArray(item) ? item as Record<string, unknown> : null;
    if (!row || !text(row.at) || Number.isNaN(Date.parse(row.at as string)) || !text(row.type) || !["INSERT", "UPDATE", "DELETE"].includes(row.operation as string)) return [];
    return [{
      at: row.at as string, actor: text(row.actor), type: row.type as string, operation: row.operation as ActivityEvent["operation"],
      statusFrom: text(row.status_from), statusTo: text(row.status_to),
      changed: Array.isArray(row.changed) ? row.changed.filter((field): field is string => typeof field === "string") : [],
      role: text(row.role), memberStatus: text(row.member_status), member: text(row.member),
    }];
  });
}

/**
 * The events to show: an accepted invitation is also recorded as the admin's membership being added
 * (with the accepting admin as the actor), so the separate acceptance record is left out.
 */
export function visibleActivity(events: ActivityEvent[]): ActivityEvent[] {
  return events.filter(event => event.type !== "new_business_owner");
}

/** A plain-language line for one event, e.g. "Business activated" or "Branding updated". */
export function describeActivity(event: ActivityEvent): ActivityLine {
  const line = (title: string, detail: string | null = null, tone: ActivityLine["tone"] = "neutral"): ActivityLine => ({ at: event.at, title, detail, actor: event.actor, tone });
  const role = event.role ? ROLE[event.role] ?? event.role.toLowerCase() : "member";
  switch (event.type) {
    case "businesses":
      if (event.operation === "INSERT") return line("Business registered", null, "good");
      if (event.operation === "DELETE") return line("Business deleted", null, "warn");
      if (event.statusFrom !== event.statusTo) {
        if (event.statusTo === "active" && event.statusFrom === "provisioning") return line("Business activated", null, "good");
        if (event.statusTo === "active") return line("Access restored", null, "good");
        if (event.statusTo === "suspended") return line("Access suspended", null, "warn");
        return line(`Status changed to ${event.statusTo ?? "unknown"}`);
      }
      return line(`${event.changed.map(field => FIELD[field] ?? "Details").filter((label, index, all) => all.indexOf(label) === index).join(", ") || "Details"} updated`);
    case "owner_invitation":
      return event.operation === "INSERT" ? line("Admin invitation sent") : line("Admin invitation updated");
    case "new_business_owner":
      return line("Admin accepted the invitation", event.member, "good");
    case "business_memberships":
      if (event.operation === "INSERT") return line(`${role[0].toUpperCase()}${role.slice(1)} added`, event.member, "good");
      if (event.operation === "DELETE") return line(`${role[0].toUpperCase()}${role.slice(1)} removed`, event.member, "warn");
      return line(event.memberStatus && event.memberStatus !== "active" ? `Member ${event.memberStatus}` : "Member updated", event.member);
    default:
      return line("Change recorded");
  }
}
