import { NextResponse, type NextRequest } from "next/server";
import { requireAdminApi } from "@/lib/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { encryptToken, makeTokenFingerprint } from "@/lib/crypto";
import { listTeamFolders } from "@/lib/figma-api";
import { rotateTokenSchema, uuidSchema } from "@/lib/validation";
import { sanitizeErrorMessage } from "@/lib/utils";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid connection ID." }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = rotateTokenSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid token update." },
      { status: 400 }
    );
  }

  const db = createSupabaseAdminClient();
  const { data: existing } = await db
    .from("figma_connections")
    .select("id, team_id, admin_user_id")
    .eq("id", id)
    .maybeSingle<{ id: string; team_id: string; admin_user_id: string }>();

  if (!existing) {
    return NextResponse.json({ error: "Connection not found." }, { status: 404 });
  }

  // Test the replacement token before overwriting the existing connection
  const check = await listTeamFolders(existing.team_id, parsed.data.token);
  if (!check.ok) {
    return NextResponse.json(
      { error: check.message },
      { status: check.kind === "rate_limited" ? 429 : 400 }
    );
  }

  let encryptedToken: string;
  try {
    encryptedToken = encryptToken(parsed.data.token);
  } catch (err) {
    return NextResponse.json({ error: sanitizeErrorMessage(err) }, { status: 500 });
  }

  const { data: updated, error } = await db
    .from("figma_connections")
    .update({
      encrypted_token: encryptedToken,
      token_fingerprint: makeTokenFingerprint(parsed.data.token),
      token_expires_at: parsed.data.expiresAt,
      token_status: "active",
      last_error: null,
      last_checked_at: new Date().toISOString(),
      rate_limit_reset_at: null,
    })
    .eq("id", id)
    .select(
      "id, admin_user_id, label, team_id, token_fingerprint, token_expires_at, token_status, last_error, last_checked_at, last_synced_at, rate_limit_reset_at, created_at, updated_at"
    )
    .single();

  if (error || !updated) {
    return NextResponse.json(
      { error: "Could not replace token." },
      { status: 500 }
    );
  }

  return NextResponse.json({ connection: updated });
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid connection ID." }, { status: 400 });
  }

  const db = createSupabaseAdminClient();
  const { error } = await db.from("figma_connections").delete().eq("id", id);
  if (error) {
    return NextResponse.json(
      { error: "Could not remove connection." },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true });
}
