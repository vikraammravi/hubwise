import { BusinessMark } from "@/components/shared/BusinessMark";
import type { LoginBranding } from "@/features/workspaces/branding-model";

/**
 * AuthShell settings for a business's own pages (sign-in, forgot and set password): its logo, accent colour
 * and palette. Without branding, the plain neutral look.
 */
export function businessShellProps(branding?: LoginBranding | null) {
  if (!branding) return { showBrand: false, brandName: "", neutral: true } as const;
  return {
    showBrand: true,
    brand: <BusinessMark name={branding.name} logoUrl={branding.logoUrl} accent={branding.accent} size="lg" showName={!branding.logoUrl} />,
    brandName: branding.name,
    accent: branding.accent,
    neutral: branding.palette !== "warm",
  };
}
