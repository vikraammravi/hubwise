import "server-only";
import { createHmac } from "node:crypto";

/**
 * A one-way fingerprint for values kept only to count them (network addresses, email addresses).
 * Keyed with a server secret, so a stored fingerprint cannot be matched by hashing guesses.
 * HASH_SECRET overrides; otherwise the database key, which only the server has.
 */
export function keyedHash(purpose: string, value: string): string {
  const secret = process.env.HASH_SECRET || process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "hubwise-local";
  return createHmac("sha256", secret).update(`${purpose}:${value}`).digest("hex");
}
