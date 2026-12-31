import "server-only";
import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  getBootstrapAdminEmails,
  isServerAdminConfigured,
  isSupabaseConfigured,
} from "@/lib/env";
import type { AppUser } from "@/types/database";

export type AuthCheckResult =
  | { ok: true; user: AppUser }
  | { ok: false; status: 401 | 403 | 503; error: string };

/**
 * Verifies the authenticated Supabase session AND confirms the user is on the
 * app allowlist (`public.users`) with `status = 'active'`.
 *
 * Also handles first-time bootstrap for `ADMIN_EMAILS` and activation of
 * invited users matching the verified auth email.
 *
 * Never trusts proxy/middleware alone (per Next.js 16 security guidance).
 */
export async function getAuthenticatedAppUser(): Promise<AuthCheckResult> {
  if (!isSupabaseConfigured() || !isServerAdminConfigured()) {
    return {
      ok: false,
      status: 503,
      error: "Supabase is not configured yet.",
    };
  }

  const supabase = await createSupabaseServerClient();
  const {
    data: { user: authUser },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !authUser || !authUser.email) {
    return { ok: false, status: 401, error: "Sign in required." };
  }

  const email = authUser.email.trim().toLowerCase();
  const adminDb = createSupabaseAdminClient();

  // Look up existing app user by auth_user_id first, then by lowercase email
  let { data: appUser } = await adminDb
    .from("users")
    .select("*")
    .eq("auth_user_id", authUser.id)
    .maybeSingle<AppUser>();

  if (!appUser) {
    const byEmail = await adminDb
      .from("users")
      .select("*")
      .eq("email", email)
      .maybeSingle<AppUser>();
    appUser = byEmail.data;
  }

  const bootstrapAdmins = getBootstrapAdminEmails();

  if (!appUser) {
    // Only allow auto-creation for explicitly configured bootstrap ADMIN_EMAILS
    if (bootstrapAdmins.has(email)) {
      const inserted = await adminDb
        .from("users")
        .insert({
          auth_user_id: authUser.id,
          email,
          role: "admin",
          status: "active",
          display_name: email.split("@")[0] ?? "Admin",
        })
        .select("*")
        .single<AppUser>();

      if (inserted.error || !inserted.data) {
        return {
          ok: false,
          status: 403,
          error: "Could not initialize admin account.",
        };
      }
      return { ok: true, user: inserted.data };
    }

    return {
      ok: false,
      status: 403,
      error: "This email has not been invited to FolioBoard.",
    };
  }

  // Removed users lose access immediately
  if (appUser.status === "removed") {
    return {
      ok: false,
      status: 403,
      error: "Your access to FolioBoard has been removed.",
    };
  }

  // Activate invited users on their first verified magic-link sign-in
  if (appUser.status === "invited" || appUser.auth_user_id !== authUser.id) {
    const updated = await adminDb
      .from("users")
      .update({
        auth_user_id: authUser.id,
        status: "active",
      })
      .eq("id", appUser.id)
      .select("*")
      .single<AppUser>();

    if (updated.error || !updated.data) {
      return {
        ok: false,
        status: 403,
        error: "Could not activate your account.",
      };
    }
    return { ok: true, user: updated.data };
  }

  return { ok: true, user: appUser };
}

export async function requireActiveUserApi(): Promise<
  { ok: true; user: AppUser } | { ok: false; response: NextResponse }
> {
  const result = await getAuthenticatedAppUser();
  if (!result.ok) {
    return {
      ok: false,
      response: NextResponse.json({ error: result.error }, { status: result.status }),
    };
  }
  return { ok: true, user: result.user };
}

export async function requireAdminApi(): Promise<
  { ok: true; user: AppUser } | { ok: false; response: NextResponse }
> {
  const result = await getAuthenticatedAppUser();
  if (!result.ok) {
    return {
      ok: false,
      response: NextResponse.json({ error: result.error }, { status: result.status }),
    };
  }
  if (result.user.role !== "admin") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Admin access is required for this action." },
        { status: 403 }
      ),
    };
  }
  return { ok: true, user: result.user };
}
