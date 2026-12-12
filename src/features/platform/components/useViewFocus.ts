"use client";
import { useEffect, useRef } from "react";

/** A view that replaces a list: on open, scroll to the top and move focus to its heading (for keyboard and screen reader users). */
export function useHeadingFocus<T extends HTMLElement>(key: string) {
  const heading = useRef<T>(null);
  useEffect(() => { window.scrollTo?.({ top: 0 }); heading.current?.focus(); }, [key]);
  return heading;
}

/** After leaving a view opened from a list, return focus to the row that opened it (marked data-opens). */
export function useReturnFocus(openId: string | null) {
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (openId) { last.current = openId; return; }
    if (!last.current) return;
    document.querySelector<HTMLElement>(`[data-opens="${CSS.escape(last.current)}"] button`)?.focus();
    last.current = null;
  }, [openId]);
}
