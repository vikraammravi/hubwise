"use client";
import { useCallback, useRef, useState } from "react";
import { fetchHiddenItems, setItemShown } from "@/features/catalog/branch-items";
import { useAsyncData } from "@/lib/useAsyncData";

/**
 * The items this branch turned off, and changes to them. Kept by the page rather than the catalog tab, so a
 * change still being saved, or one that failed, is not lost when the branch switches tabs.
 * `hidden` is null until the list is known: show every item then, so ordering never depends on it.
 */
export function useBranchItems() {
  const { data: hidden, loading, error, mutate } = useAsyncData(fetchHiddenItems, { refreshOnFocus: false });
  const running = useRef(new Set<string>());
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());

  const toggle = useCallback(async (itemId: string, shown: boolean) => {
    // One change at a time per item, so a quick second tap cannot overtake the first.
    if (running.current.has(itemId)) return;
    running.current.add(itemId);
    setSaving(new Set(running.current));
    setFailed(previous => withItem(previous, itemId, false));
    try {
      await setItemShown(itemId, shown);
      mutate(current => withItem(current ?? new Set(), itemId, !shown));
    } catch {
      setFailed(previous => withItem(previous, itemId, true));
    } finally {
      running.current.delete(itemId);
      setSaving(new Set(running.current));
    }
  }, [mutate]);

  return { hidden, loading, loadFailed: !!error && !hidden, saving, failed, toggle };
}

function withItem(items: ReadonlySet<string>, itemId: string, present: boolean): Set<string> {
  const next = new Set(items);
  if (present) next.add(itemId); else next.delete(itemId);
  return next;
}
