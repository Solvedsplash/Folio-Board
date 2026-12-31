import { NextResponse, type NextRequest } from "next/server";
import { requireAdminApi } from "@/lib/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { inviteUserSchema } from "@/lib/validation";
import type { AppUser } from "@/types/database";

export async function GET() {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const db = createSupabaseAdminClient();
  const { data, error } = await db
    .from("users")
    .select("*")
    .order("status", { ascending: true })
    .order("role", { ascending: true })
    .order("created_at", { ascending: true });

  if (error) {
    return NextResponse.json({ error: "Could not load users." }, { status: 500 });
  }

  return NextResponse.json({ users: (data ?? []) as AppUser[] });
}

export async function POST(request: NextRequest) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = inviteUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid invite details." },
      { status: 400 }
    );
  }

  const { email, displayName, role } = parsed.data;
  const db = createSupabaseAdminClient();

  const { data: existing } = await db
    .from("users")
    .select("*")
    .eq("email", email)
    .maybeSingle<AppUser>();

  let appUser: AppUser;

  if (existing) {
    if (existing.status !== "removed") {
      return NextResponse.json(
        { error: "That email is already invited or active." },
        { status: 409 }
      );
    }

    const reactivated = await db
      .from("users")
      .update({
        role,
        status: "invited",
        display_name: displayName || existing.display_name,
        removed_at: null,
        invited_by: auth.user.id,
      })
      .eq("id", existing.id)
      .select("*")
      .single<AppUser>();

    if (reactivated.error || !reactivated.data) {
      return NextResponse.json({ error: "Could not re-invite user." }, { status: 500 });
    }
    appUser = reactivated.data;

    if (existing.auth_user_id) {
      await db.auth.admin.updateUserById(existing.auth_user_id, {
        ban_duration: "none",
      });
    }
  } else {
    const inserted = await db
      .from("users")
      .insert({
        email,
        display_name: displayName || email.split("@")[0] || null,
        role,
        status: "invited",
        invited_by: auth.user.id,
      })
      .select("*")
      .single<AppUser>();

    if (inserted.error || !inserted.data) {
      return NextResponse.json({ error: "Could not create invite." }, { status: 500 });
    }
    appUser = inserted.data;
  }

  return NextResponse.json({ user: appUser }, { status: 201 });
}
