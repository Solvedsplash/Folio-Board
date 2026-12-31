import { NextResponse, type NextRequest } from "next/server";
import { requireAdminApi } from "@/lib/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { updateUserRoleSchema, uuidSchema } from "@/lib/validation";
import type { AppUser } from "@/types/database";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid user ID." }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = updateUserRoleSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid role." }, { status: 400 });
  }

  const db = createSupabaseAdminClient();
  const { data: target } = await db
    .from("users")
    .select("*")
    .eq("id", id)
    .maybeSingle<AppUser>();

  if (!target) {
    return NextResponse.json({ error: "User not found." }, { status: 404 });
  }

  // Last-admin check (also enforced by DB trigger `trg_prevent_last_admin_loss`)
  if (target.role === "admin" && parsed.data.role !== "admin") {
    const { count } = await db
      .from("users")
      .select("id", { count: "exact", head: true })
      .eq("role", "admin")
      .neq("status", "removed")
      .neq("id", id);

    if ((count ?? 0) === 0) {
      return NextResponse.json(
        { error: "Cannot demote the last admin." },
        { status: 409 }
      );
    }
  }

  const { data: updated, error } = await db
    .from("users")
    .update({ role: parsed.data.role })
    .eq("id", id)
    .select("*")
    .single<AppUser>();

  if (error || !updated) {
    return NextResponse.json(
      { error: error?.message ?? "Could not update role." },
      { status: 409 }
    );
  }

  return NextResponse.json({ user: updated });
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid user ID." }, { status: 400 });
  }

  const db = createSupabaseAdminClient();
  const { data: target } = await db
    .from("users")
    .select("*")
    .eq("id", id)
    .maybeSingle<AppUser>();

  if (!target) {
    return NextResponse.json({ error: "User not found." }, { status: 404 });
  }

  // Last-admin check (also enforced by DB trigger `trg_prevent_last_admin_loss`)
  if (target.role === "admin" && target.status !== "removed") {
    const { count } = await db
      .from("users")
      .select("id", { count: "exact", head: true })
      .eq("role", "admin")
      .neq("status", "removed")
      .neq("id", id);

    if ((count ?? 0) === 0) {
      return NextResponse.json(
        { error: "Cannot remove the last admin." },
        { status: 409 }
      );
    }
  }

  // Soft-remove to end access immediately while keeping all their notes intact
  const { error } = await db
    .from("users")
    .update({
      status: "removed",
      removed_at: new Date().toISOString(),
    })
    .eq("id", id);

  if (error) {
    return NextResponse.json(
      { error: error.message ?? "Could not remove user." },
      { status: 409 }
    );
  }

  // Ban auth user immediately so existing JWTs/sessions cannot refresh or sign back in
  if (target.auth_user_id) {
    await db.auth.admin.updateUserById(target.auth_user_id, {
      ban_duration: "876000h", // 100 years
    });
  }

  return NextResponse.json({ ok: true });
}
