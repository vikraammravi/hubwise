import { supabase } from "@/lib/supabase/client";

/** Items this branch turned off. Everything else is on, including items the kitchen adds later. */
export async function fetchHiddenItems(signal: AbortSignal): Promise<Set<string>> {
  const { data, error } = await supabase.from("branch_hidden_items").select("item_id").abortSignal(signal);
  if (error) throw new Error(error.message);
  return new Set((data ?? []).map(row => row.item_id as string));
}

/** The database fills in the signed-in manager's own branch. */
export async function setItemShown(itemId: string, shown: boolean): Promise<void> {
  const choices = supabase.from("branch_hidden_items");
  const { error } = shown ? await choices.delete().eq("item_id", itemId) : await choices.insert({ item_id: itemId });
  // Already turned off, for example on another phone: that is the result asked for.
  if (error && !(error.code === "23505" && !shown)) throw new Error(error.message);
}
