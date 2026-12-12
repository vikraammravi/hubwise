import "server-only";
import { createSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * The only place that talks to the sign-in service about passwords. Moving off Supabase Auth
 * means replacing these two functions.
 */
export async function setPassword(userId: string, password: string, admin = createSupabaseAdmin()): Promise<boolean> {
  const { error } = await admin.auth.admin.updateUserById(userId, { password });
  return !error;
}

/** Ends every session of the account (refresh tokens and sessions); issued access tokens expire within the hour. */
export async function signOutEverywhere(userId: string, admin = createSupabaseAdmin()): Promise<boolean> {
  const { error } = await admin.rpc("end_user_sessions", { p_user_id: userId });
  return !error;
}
