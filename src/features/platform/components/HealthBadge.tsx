import { AlertTriangle, CheckCircle2, CircleDot, PauseCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import type { BusinessHealth, HealthLevel } from "../health";

const STYLE: Record<HealthLevel, { className: string; icon: typeof CheckCircle2 }> = {
  good: { className: "bg-emerald-50 text-emerald-800 ring-emerald-200", icon: CheckCircle2 },
  watch: { className: "bg-amber-50 text-amber-800 ring-amber-200", icon: CircleDot },
  risk: { className: "bg-red-50 text-red-800 ring-red-200", icon: AlertTriangle },
  paused: { className: "bg-slate-100 text-slate-700 ring-slate-200", icon: PauseCircle },
};

/** Health as a written label with an icon (never colour alone). */
export function HealthBadge({ health, className }: { health: BusinessHealth; className?: string }) {
  const style = STYLE[health.level];
  return <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", style.className, className)}>
    <style.icon aria-hidden className="size-3.5" />{health.label}
  </span>;
}
