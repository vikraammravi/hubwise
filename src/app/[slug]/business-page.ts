import "server-only";
import { notFound, redirect } from "next/navigation";
import { platformDeployment } from "@/lib/app-surface";
import { businessWorkspacesEnabled } from "@/features/workspaces/context";
import { businessAuthPath, businessEntryPath, businessSlugFromAddress, type BusinessAuthPage } from "@/features/workspaces/business-address";
import { createSupabaseServer } from "@/lib/supabase/server";
import { parseLoginBranding } from "@/features/workspaces/branding-model";

/**
 * The business behind /<address>/<page>, with its sign-in address. Only on the business app with
 * workspaces on; an alternative spelling of an address (e.g. /ahaa) moves to the public one (/aaha).
 */
export async function businessPage(params: Promise<{ slug: string }>, page: BusinessAuthPage, search = "") {
  const { slug: address } = await params;
  const slug = businessSlugFromAddress(address);
  if (platformDeployment() || !businessWorkspacesEnabled() || !slug) notFound();
  const entry = businessEntryPath(slug);
  const path = businessAuthPath(slug, page);
  if (!entry || !path) notFound();
  if (path !== `/${address}/${page}`) redirect(`${path}${search}`);
  return { slug, entry, address: entry.slice(1) };
}

/** The business's sign-in look (logo, accent, palette), as on its sign-in page. An unknown business is not found. */
export async function businessLoginBranding(slug: string) {
  const supabase = await createSupabaseServer({ workspace: false });
  const { data, error } = await supabase.rpc("business_login_branding", { p_slug: slug });
  if (error) throw new Error("Unable to load sign-in details.");
  return parseLoginBranding(data) ?? notFound();
}
