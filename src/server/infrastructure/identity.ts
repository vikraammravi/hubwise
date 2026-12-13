import "server-only";
import { createSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * The only place that talks to the sign-in service about passwords, sessions and sign-in emails. Moving off
 * Supabase Auth means replacing these functions.
 */
export async function setPassword(userId: string, password: string, admin = createSupabaseAdmin()): Promise<boolean> {
  const { error } = await admin.auth.admin.updateUserById(userId, { password });
  return !error;
}

/** Changes a member's sign-in email in one step with their profile. The database checks that the actor may do it. */
export async function changeMemberEmail(input: { businessId: string; actorId: string; userId: string; email: string }, admin = createSupabaseAdmin()): Promise<void> {
  const { error } = await admin.rpc("set_business_user_email", { p_business_id: input.businessId, p_actor_id: input.actorId, p_user_id: input.userId, p_email: input.email });
  if (error) throw new Error(error.code === "P0001" ? error.message : error.code === "23505" ? "That email is already used by another account" : "The email could not be changed. Try again.");
}

/** Ends every session of the account (refresh tokens and sessions); issued access tokens expire within the hour. */
export async function signOutEverywhere(userId: string, admin = createSupabaseAdmin()): Promise<boolean> {
  const { error } = await admin.rpc("end_user_sessions", { p_user_id: userId });
  return !error;
}
