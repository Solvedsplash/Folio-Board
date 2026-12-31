import { NextResponse, type NextRequest } from "next/server";
import { requireAdminApi } from "@/lib/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { encryptToken, makeTokenFingerprint } from "@/lib/crypto";
import { getTeamMetadata, listTeamFolders } from "@/lib/figma-api";
import { parseBulkTeamEntries } from "@/lib/figma-urls";
import { bulkConnectSchema } from "@/lib/validation";
import { sanitizeErrorMessage } from "@/lib/utils";

export const maxDuration = 60;

export interface BulkTeamResult {
  teamId: string;
  label: string;
  status: "connected" | "rate_limited" | "failed" | "skipped";
  foldersCount?: number;
  statusCode?: number;
  error?: string;
}

/**
 * Admin-only bulk Figma connection endpoint.
 * Accepts ONE personal access token + expiry date + multiple team URLs/IDs,
 * encrypts the token with AES-256-GCM, verifies each team against the v2 folders
 * API, auto-fills team names where available, and stores discovered top-level folders.
 */
export async function POST(request: NextRequest) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = bulkConnectSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid bulk connection payload." },
      { status: 400 }
    );
  }

  const { token, expiresAt, teamsInput, autoSelectAllFolders } = parsed.data;
  const parsedTeams = parseBulkTeamEntries(teamsInput);

  if (parsedTeams.valid.length === 0) {
    return NextResponse.json(
      {
        error:
          "No valid Figma team IDs found. Paste team URLs like https://www.figma.com/files/team/123456789/... (one per line).",
        invalidEntries: parsedTeams.invalid,
      },
      { status: 400 }
    );
  }

  if (parsedTeams.valid.length > 50) {
    return NextResponse.json(
      { error: "Please connect at most 50 teams per batch." },
      { status: 400 }
    );
  }

  let encryptedToken: string;
  try {
    encryptedToken = encryptToken(token);
  } catch (err) {
    return NextResponse.json({ error: sanitizeErrorMessage(err) }, { status: 500 });
  }

  const fingerprint = makeTokenFingerprint(token);
  const nowIso = new Date().toISOString();
  const db = createSupabaseAdminClient();

  const results: BulkTeamResult[] = [];
  let rateLimitedRetryAfter: number | null = null;
  let totalFoldersDiscovered = 0;

  for (const entry of parsedTeams.valid) {
    if (rateLimitedRetryAfter !== null) {
      results.push({
        teamId: entry.teamId,
        label: entry.suggestedLabel,
        status: "skipped",
        error: `Skipped because Figma returned 429 rate limit. Retry after ${rateLimitedRetryAfter}s.`,
      });
      continue;
    }

    // 1) Verify folders:read access and discover top-level folders (v2 API)
    const foldersRes = await listTeamFolders(entry.teamId, token);
    if (!foldersRes.ok) {
      if (foldersRes.kind === "rate_limited") {
        rateLimitedRetryAfter = foldersRes.rateLimit?.retryAfterSeconds ?? 60;
        results.push({
          teamId: entry.teamId,
          label: entry.suggestedLabel,
          status: "rate_limited",
          statusCode: 429,
          error: foldersRes.message,
        });
        continue;
      }

      results.push({
        teamId: entry.teamId,
        label: entry.suggestedLabel,
        status: "failed",
        statusCode: foldersRes.status,
        error: foldersRes.message,
      });

      // Stop immediately on 401 — the token itself is invalid/expired for all teams
      if (foldersRes.kind === "unauthorized") {
        for (const remaining of parsedTeams.valid.slice(results.length)) {
          results.push({
            teamId: remaining.teamId,
            label: remaining.suggestedLabel,
            status: "skipped",
            error: "Skipped because the token was rejected (401).",
          });
        }
        break;
      }
      continue;
    }

    // 2) Best-effort team name lookup (never fails the connection if unavailable)
    let resolvedLabel = entry.suggestedLabel;
    const metaRes = await getTeamMetadata(entry.teamId, token);
    if (metaRes.ok && metaRes.data.name?.trim()) {
      resolvedLabel = metaRes.data.name.trim().slice(0, 120);
    }

    // 3) Upsert encrypted connection
    const { data: connection, error: connErr } = await db
      .from("figma_connections")
      .upsert(
        {
          admin_user_id: auth.user.id,
          label: resolvedLabel,
          team_id: entry.teamId,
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
      .select("id")
      .single<{ id: string }>();

    if (connErr || !connection) {
      results.push({
        teamId: entry.teamId,
        label: resolvedLabel,
        status: "failed",
        error: "Could not store encrypted connection in database.",
      });
      continue;
    }

    // 4) Upsert deduplicated top-level folders
    const discoveredFolders = Array.isArray(foldersRes.data.folders)
      ? foldersRes.data.folders
      : [];
    const { data: existingRows } = await db
      .from("folders")
      .select("figma_folder_id, is_selected, is_visible, sort_order")
      .eq("team_id", entry.teamId);

    const existingMap = new Map(
      (existingRows ?? []).map((r) => [r.figma_folder_id as string, r])
    );
    let maxSort = Math.max(
      -1,
      ...(existingRows ?? []).map((r) => (r.sort_order as number) ?? 0)
    );

    for (const folder of discoveredFolders) {
      const existing = existingMap.get(folder.id);
      const selected = existing
        ? (existing.is_selected as boolean)
        : Boolean(autoSelectAllFolders);
      const visible = existing
        ? (existing.is_visible as boolean)
        : Boolean(autoSelectAllFolders);

      const upserted = await db
        .from("folders")
        .upsert(
          {
            figma_folder_id: folder.id,
            team_id: entry.teamId,
            parent_folder_id: null,
            parent_figma_folder_id: null,
            root_folder_id: null,
            depth: 0,
            name: folder.name,
            sharing_audience_control: folder.sharing_audience_control ?? null,
            is_selected: selected,
            is_visible: visible,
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
            team_id: entry.teamId,
            has_access: true,
            last_access_error: null,
            last_seen_at: nowIso,
          },
          { onConflict: "folder_id,connection_id" }
        );
      }
    }

    totalFoldersDiscovered += discoveredFolders.length;
    results.push({
      teamId: entry.teamId,
      label: resolvedLabel,
      status: "connected",
      foldersCount: discoveredFolders.length,
    });
  }

  const connectedCount = results.filter((r) => r.status === "connected").length;
  const failedCount = results.filter((r) => r.status === "failed").length;

  return NextResponse.json(
    {
      ok: connectedCount > 0,
      connectedCount,
      failedCount,
      totalFoldersDiscovered,
      duplicatesRemoved: parsedTeams.duplicatesRemoved,
      invalidEntries: parsedTeams.invalid,
      rateLimitedRetryAfter,
      results,
    },
    { status: connectedCount > 0 ? 200 : 400 }
  );
}
