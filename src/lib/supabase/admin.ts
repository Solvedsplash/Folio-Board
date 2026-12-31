import "server-only";
import { createClient } from "@supabase/supabase-js";
import { getPublicSupabaseEnv, getServiceRoleKey } from "@/lib/env";

/**
 * Privileged Supabase client using the secret / service role key.
 * STRICTLY SERVER ONLY — bypasses RLS.
 * Only call from verified server handlers, cron routes, and internal sync jobs.
 */
export function createSupabaseAdminClient() {
  const { url } = getPublicSupabaseEnv();
  const serviceKey = getServiceRoleKey();

  return createClient(url, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
