"use client";
import { CheckCircle2, Circle, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import type { PlatformBusiness } from "../data";
import { FEATURE_LABELS, SETUP_LABELS, SETUP_STEPS, USAGE_FEATURES, lastSeen, setupProgress, type BusinessUsage } from "../usage-model";

/** One business's usage on its console page: setup, people and feature use. AI scanning is under Usage, and email under Email. */
export function BusinessUsageCard({ business, usage, now }: { business: Pick<PlatformBusiness, "name">; usage: BusinessUsage; now: number }) {
  const progress = setupProgress(usage);
  return <div className="px-4 py-4 sm:px-5">
    <div className="grid gap-4 md:grid-cols-2">
      <section aria-label={`Setup for ${business.name}`} className="space-y-2 rounded-lg border p-3">
        <div className="flex items-center justify-between text-xs font-medium"><span>Setup</span><span className="tabular-nums text-muted-foreground">{progress.done}/{progress.total}</span></div>
        <div className="flex gap-1" aria-hidden>{SETUP_STEPS.map(step => <span key={step} className={cn("h-1.5 flex-1 rounded-full", usage.setup[step] ? "bg-primary" : "bg-muted")} />)}</div>
        <ul className="space-y-1">
          {SETUP_STEPS.map(step => <li key={step} className={cn("flex items-center gap-2 text-xs", usage.setup[step] ? "text-foreground" : "text-muted-foreground")}>
            {usage.setup[step] ? <CheckCircle2 className="size-3.5 text-emerald-600" aria-hidden /> : <Circle className="size-3.5" aria-hidden />}
            {SETUP_LABELS[step]}<span className="sr-only">{usage.setup[step] ? ": done" : ": not yet"}</span>
          </li>)}
        </ul>
        <p className="flex items-center gap-1.5 pt-1 text-xs text-muted-foreground"><Users className="size-3.5" aria-hidden />{usage.people.members} people · {usage.people.active7d} signed in this week · {usage.branches} {usage.branches === 1 ? "branch" : "branches"}</p>
      </section>

      <section aria-label={`Feature usage for ${business.name}`} className="rounded-lg border p-3">
        <div className="mb-2 flex items-center justify-between text-xs font-medium"><span>Features</span><span className="text-muted-foreground">Last 30 days</span></div>
        <ul className="divide-y text-xs">
          {USAGE_FEATURES.map(key => {
            const feature = usage.features[key];
            const used = feature.total > 0;
            return <li key={key} className="flex items-center justify-between gap-2 py-1.5">
              <span className={cn("flex items-center gap-1.5", !used && "text-muted-foreground")}>
                <span aria-hidden className={cn("size-1.5 rounded-full", feature.recent > 0 ? "bg-emerald-500" : used ? "bg-amber-400" : "bg-muted-foreground/30")} />
                {FEATURE_LABELS[key]}
              </span>
              <span className="text-right text-muted-foreground">{used
                ? <><span className="font-medium tabular-nums text-foreground">{feature.recent}</span> · {lastSeen(feature.lastAt, now).toLowerCase()}</>
                : "Not used yet"}</span>
            </li>;
          })}
        </ul>
      </section>
    </div>
  </div>;
}
