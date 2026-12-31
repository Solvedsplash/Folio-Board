import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getAuthenticatedAppUser } from "@/lib/auth";
import { getAppUrl, isSupabaseConfigured } from "@/lib/env";

export async function GET(request: NextRequest) {
  if (!isSupabaseConfigured()) {
    return NextResponse.redirect(`${getAppUrl()}/login?error=unconfigured`);
  }

  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const nextRaw = searchParams.get("next") ?? "/";
  // Prevent open redirect attacks: allow only same-origin relative paths
  const nextPath =
    nextRaw.startsWith("/") && !nextRaw.startsWith("//") ? nextRaw : "/";

  if (code) {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      const auth = await getAuthenticatedAppUser();
      if (!auth.ok) {
        // Sign out uninvited or removed users immediately so no dangling session stays
        await supabase.auth.signOut();
        const reason = auth.error.toLowerCase().includes("removed")
          ? "removed"
          : "not_invited";
        return NextResponse.redirect(`${getAppUrl()}/login?error=${reason}`);
      }
      return NextResponse.redirect(`${getAppUrl()}${nextPath}`);
    }
  }

  return NextResponse.redirect(`${getAppUrl()}/login?error=auth_callback_failed`);
}
