import { BUSINESS_COOKIE, LEGACY_BUSINESS_COOKIE, validBusinessId } from "./context";

export function saveBusinessSelection(id: string | null) {
  if (id !== null && !validBusinessId(id)) throw new Error("Invalid workspace selection.");
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  // Also under the old name, so a tab opened before December 2026 still finds the selection; drop it in a later release.
  for (const name of [BUSINESS_COOKIE, LEGACY_BUSINESS_COOKIE]) {
    document.cookie = `${name}=${id ?? ""}; Path=/; SameSite=Lax${secure}${id === null ? "; Max-Age=0" : ""}`;
  }
}
