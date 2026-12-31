import { NextResponse, type NextRequest } from "next/server";
import { requireAdminApi } from "@/lib/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { encryptToken, makeTokenFingerprint } from "@/lib/crypto";
import { listTeamFolders } from "@/lib/figma-api";
import { createConnectionSchema } from "@/lib/validation";
import { sanitizeErrorMessage } from "@/lib/utils";
import type { SafeFigmaConnection } from "@/types/database";

const SAFE_CONNECTION_COLUMNS =
  "id, admin_user_id, label, team_id, token_fingerprint, token_expires_at, token_status, last_error, last_checked_at, last_synced_at, rate_limit_reset_at, created_at, updated_at, owner:users!figma_connections_admin_user_id_fkey(email)";

export async function GET() {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const db = createSupabaseAdminClient();
  const { data, error } = await db
    .from("figma_connections")
    .select(SAFE_CONNECTION_COLUMNS)
    .order("created_at", { ascending: false });

  if (error) {
    return NextResponse.json(
      { error: "Could not load Figma connections." },
      { status: 500 }
    );
  }

  const connections: SafeFigmaConnection[] = (data ?? []).map((row) => {
    const owner = (row as unknown as { owner?: { email?: string } }).owner;
    return {
      id: row.id as string,
      admin_user_id: row.admin_user_id as string,
      label: row.label as string,
      team_id: row.team_id as string,
      token_fingerprint: row.token_fingerprint as string,
      token_expires_at: row.token_expires_at as string,
      token_status: row.token_status as SafeFigmaConnection["token_status"],
      last_error: row.last_error as string | null,
      last_checked_at: row.last_checked_at as string | null,
      last_synced_at: row.last_synced_at as string | null,
      rate_limit_reset_at: row.rate_limit_reset_at as string | null,
      created_at: row.created_at as string,
      updated_at: row.updated_at as string,
      owner_email: owner?.email,
    };
  });

  return NextResponse.json({ connections });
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

  const parsed = createConnectionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid connection details." },
      { status: 400 }
    );
  }

  const { label, teamId, token, expiresAt } = parsed.data;

  // Verify token against Figma REST API v2 BEFORE saving
  const check = await listTeamFolders(teamId, token);
  if (!check.ok) {
    return NextResponse.json(
      {
        error: check.message,
        kind: check.kind,
        statusCode: check.status,
      },
      { status: check.kind === "rate_limited" ? 429 : 400 }
    );
  }

  let encryptedToken: string;
  try {
    encryptedToken = encryptToken(token);
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeErrorMessage(err) },
      { status: 500 }
    );
  }

  const fingerprint = makeTokenFingerprint(token);
  const nowIso = new Date().toISOString();
  const db = createSupabaseAdminClient();

  const { data: connection, error: connErr } = await db
    .from("figma_connections")
    .upsert(
      {
        admin_user_id: auth.user.id,
        label,
        team_id: teamId,
        encrypted_token: encryptedToken,
        token_fingerprint: fingerprint,
        token_expires_at: expiresAt,
        token_status: "active",
        last_error: null,
        last_checked_at: nowIso,
        rate_limit_reset_at: null,
      },
      { onConflict: "admin_user_id,team_id" }
    )
    .select(
      "id, admin_user_id, label, team_id, token_fingerprint, token_expires_at, token_status, last_error, last_checked_at, last_synced_at, rate_limit_reset_at, created_at, updated_at"
    )
    .single();

  if (connErr || !connection) {
    return NextResponse.json(
      { error: "Could not save Figma connection." },
      { status: 500 }
    );
  }

  // Upsert discovered top-level folders (deduplicated across admins by figma_folder_id!)
  const discoveredFolders = Array.isArray(check.data.folders) ? check.data.folders : [];
  const { data: existingRows } = await db
    .from("folders")
    .select("figma_folder_id, is_selected, is_visible, sort_order")
    .eq("team_id", teamId);
  const existingMap = new Map(
    (existingRows ?? []).map((r) => [r.figma_folder_id as string, r])
  );
  let maxSort = Math.max(-1, ...(existingRows ?? []).map((r) => (r.sort_order as number) ?? 0));

  for (const folder of discoveredFolders) {
    const existing = existingMap.get(folder.id);
    const upserted = await db
      .from("folders")
      .upsert(
        {
          figma_folder_id: folder.id,
          team_id: teamId,
          parent_folder_id: null,
          parent_figma_folder_id: null,
          root_folder_id: null,
          depth: 0,
          name: folder.name,
          sharing_audience_control: folder.sharing_audience_control ?? null,
          is_selected: existing ? (existing.is_selected as boolean) : false,
          is_visible: existing ? (existing.is_visible as boolean) : false,
          sort_order: existing ? (existing.sort_order as number) : ++maxSort,
          figma_created_at: folder.created_at ?? null,
          last_synced_at: nowIso,
          archived_at: null,
        },
        { onConflict: "figma_folder_id" }
      )
      .select("id")
      .single<{ id: string }>();

    if (upserted.data) {
      await db.from("folder_connections").upsert(
        {
          folder_id: upserted.data.id,
          connection_id: connection.id,
          team_id: teamId,
          has_access: true,
          last_access_error: null,
          last_seen_at: nowIso,
        },
        { onConflict: "folder_id,connection_id" }
      );
    }
  }

  return NextResponse.json(
    {
      connection: { ...connection, owner_email: auth.user.email },
      discoveredFoldersCount: discoveredFolders.length,
    },
    { status: 201 }
  );
}
