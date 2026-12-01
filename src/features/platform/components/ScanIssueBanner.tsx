import { Banner } from "@/components/shared/Banner";
import { platformScanIssue, type ScanReport } from "../scan-health";
import { lastSeen } from "../usage-model";

/** A platform-wide AI scanning problem, in words; nothing while scanning works, and a plain notice when it is unknown. */
export function ScanIssueBanner({ scans, now }: { scans: ScanReport | null | undefined; now: number }) {
  if (!scans) return <Banner tone="info">Scan failures could not be loaded, so AI scanning problems are not shown right now.</Banner>;
  const issue = platformScanIssue(scans);
  if (!issue) return null;
  return <div role="alert"><Banner tone={issue.level === "down" ? "danger" : "warn"}>
    <p className="font-semibold">{issue.title}</p>
    <p className="mt-0.5">
      {issue.atLeast ? "At least " : ""}{issue.failures} failed attempts in a row, starting {lastSeen(issue.since, now).toLowerCase()}{issue.atLeast ? " or earlier" : ""}, the latest {lastSeen(issue.lastFailureAt, now).toLowerCase()}.
      {" "}Last successful scan: {lastSeen(scans.lastSuccessAt, now).toLowerCase()}.
    </p>
    <p className="mt-0.5">{issue.advice} Staff can still enter details by hand. This clears after the next successful scan.</p>
  </Banner></div>;
}
