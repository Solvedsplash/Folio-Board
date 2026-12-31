import "server-only";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { decryptToken } from "@/lib/crypto";
import {
  listFolderFiles,
  listSubfolders,
  listTeamFolders,
  normalizeEditorType,
} from "@/lib/figma-api";
import { daysUntilDate, sanitizeErrorMessage } from "@/lib/utils";
import type { SyncErrorEntry, SyncRunRow } from "@/types/database";

const MAX_NESTING_DEPTH = 12;
const DEFAULT_TIME_BUDGET_MS = 25_000;
const LEASE_DURATION_MS = 60_000;
const MAX_ERRORS_STORED = 50;

interface ConnectionRecord {
  id: string;
  admin_user_id: string;
  label: string;
  team_id: string;
  encrypted_token: string;
  token_expires_at: string;
  token_status: "active" | "expired" | "invalid" | "revoked";
  rate_limit_reset_at: string | null;
}

interface SyncTaskRow {
  id: string;
  sync_run_id: string;
  task_type: "list_team_folders" | "list_subfolders" | "list_folder_files" | "cache_thumbnail";
  target_id: string;
  parent_figma_folder_id: string | null;
  root_figma_folder_id: string | null;
  depth: number;
  preferred_connection_id: string | null;
  attempted_connection_ids: string[];
  status: "pending" | "running" | "done" | "failed" | "skipped";
  attempts: number;
  max_attempts: number;
  available_at: string;
  last_error: string | null;
  last_status_code: number | null;
  result_meta: Record<string, unknown> | null;
}

interface SyncProgress {
  seen_folder_ids?: string[];
  seen_file_keys?: string[];
  teams_completed?: string[];
  folder_fetch_errors?: number;
  has_403_or_partial?: boolean;
  last_message?: string;
}

/**
 * Pure safety gate: determines whether missing items may be archived.
 * Never archive on a partial, failed, or access-denied sync!
 */
export function shouldArchiveMissingItems(params: {
  allCoreTasksDone: boolean;
  failedTasksCount: number;
  hasAccessDeniedOrPartialError: boolean;
  seenTeamsCount: number;
  activeTeamsCount: number;
}): boolean {
  return (
    params.allCoreTasksDone &&
    params.failedTasksCount === 0 &&
    !params.hasAccessDeniedOrPartialError &&
    params.activeTeamsCount > 0 &&
    params.seenTeamsCount >= params.activeTeamsCount
  );
}

function appendUnique(list: string[] | undefined, value: string): string[] {
  const set = new Set(list ?? []);
  set.add(value);
  return Array.from(set);
}

function appendUniqueMany(list: string[] | undefined, values: string[]): string[] {
  const set = new Set(list ?? []);
  for (const v of values) set.add(v);
  return Array.from(set);
}

function pushError(
  existing: SyncErrorEntry[] | undefined,
  entry: SyncErrorEntry
): SyncErrorEntry[] {
  const list = Array.isArray(existing) ? [...existing] : [];
  list.push({
    ...entry,
    message: sanitizeErrorMessage(entry.message),
  });
  return list.slice(-MAX_ERRORS_STORED);
}

function pickConnection(
  candidates: ConnectionRecord[],
  attemptedIds: string[],
  preferredId: string | null
): { connection: ConnectionRecord | null; earliestRetryAt: string | null } {
  const now = Date.now();
  const attempted = new Set(attemptedIds);

  const usable = candidates.filter((c) => {
    if (c.token_status !== "active") return false;
    if (daysUntilDate(c.token_expires_at) < 0) return false;
    if (attempted.has(c.id)) return false;
    return true;
  });

  if (usable.length === 0) {
    return { connection: null, earliestRetryAt: null };
  }

  const ready = usable.filter((c) => {
    if (!c.rate_limit_reset_at) return true;
    return Date.parse(c.rate_limit_reset_at) <= now;
  });

  if (ready.length === 0) {
    const earliest = usable
      .map((c) => (c.rate_limit_reset_at ? Date.parse(c.rate_limit_reset_at) : now))
      .sort((a, b) => a - b)[0];
    return {
      connection: null,
      earliestRetryAt: earliest ? new Date(earliest).toISOString() : null,
    };
  }

  const preferred = preferredId ? ready.find((c) => c.id === preferredId) : undefined;
  return { connection: preferred ?? ready[0] ?? null, earliestRetryAt: null };
}

/**
 * Starts a new sync run or returns the existing active run (enforced by DB partial unique index).
 */
export async function startOrGetSyncRun(params: {
  triggeredBy: string | null;
  triggerSource: "manual" | "cron";
}): Promise<{ run: SyncRunRow; created: boolean }> {
  const db = createSupabaseAdminClient();

  // First check for an existing active run
  const existing = await db
    .from("sync_runs")
    .select("*")
    .in("status", ["queued", "running", "waiting_rate_limit", "paused"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<SyncRunRow>();

  if (existing.data) {
    return { run: existing.data, created: false };
  }

  // Load active connections
  const { data: connections, error: connError } = await db
    .from("figma_connections")
    .select("id, admin_user_id, label, team_id, encrypted_token, token_expires_at, token_status, rate_limit_reset_at")
    .eq("token_status", "active");

  if (connError) {
    throw new Error(`Could not load Figma connections: ${sanitizeErrorMessage(connError.message)}`);
  }

  const activeConnections = ((connections ?? []) as ConnectionRecord[]).filter((c) => {
    if (daysUntilDate(c.token_expires_at) < 0) return false;
    return true;
  });

  // Mark any date-expired tokens automatically
  const expiredIds = ((connections ?? []) as ConnectionRecord[])
    .filter((c) => daysUntilDate(c.token_expires_at) < 0)
    .map((c) => c.id);
  if (expiredIds.length > 0) {
    await db
      .from("figma_connections")
      .update({
        token_status: "expired",
        last_error: "Token expiry date has passed. Replace the token to resume syncing.",
      })
      .in("id", expiredIds);
  }

  if (activeConnections.length === 0) {
    throw new Error("No active, non-expired Figma connections available to sync.");
  }

  // Deduplicate by team_id so each team's root folder list is fetched once (with failover to other admins)
  const teamIds = Array.from(new Set(activeConnections.map((c) => c.team_id)));

  const inserted = await db
    .from("sync_runs")
    .insert({
      status: "queued",
      triggered_by: params.triggeredBy,
      trigger_source: params.triggerSource,
      total_tasks: teamIds.length,
      completed_tasks: 0,
      failed_tasks: 0,
      items_synced: 0,
      items_archived: 0,
      progress: {
        seen_folder_ids: [],
        seen_file_keys: [],
        teams_completed: [],
        folder_fetch_errors: 0,
        has_403_or_partial: false,
        last_message: `Queued ${teamIds.length} team(s) for sync.`,
      } satisfies SyncProgress,
      errors: [],
    })
    .select("*")
    .single<SyncRunRow>();

  if (inserted.error) {
    // Handle concurrent race hitting `one_active_sync_run` unique index gracefully
    const race = await db
      .from("sync_runs")
      .select("*")
      .in("status", ["queued", "running", "waiting_rate_limit", "paused"])
      .limit(1)
      .maybeSingle<SyncRunRow>();
    if (race.data) {
      return { run: race.data, created: false };
    }
    throw new Error(`Could not create sync run: ${sanitizeErrorMessage(inserted.error.message)}`);
  }

  const run = inserted.data;

  const initialTasks = teamIds.map((teamId) => {
    const preferred = activeConnections.find((c) => c.team_id === teamId) ?? null;
    return {
      sync_run_id: run.id,
      task_type: "list_team_folders" as const,
      target_id: teamId,
      depth: 0,
      preferred_connection_id: preferred?.id ?? null,
      status: "pending" as const,
    };
  });

  await db.from("sync_tasks").upsert(initialTasks, {
    onConflict: "sync_run_id,task_type,target_id",
    ignoreDuplicates: true,
  });

  return { run, created: true };
}

/**
 * Processes pending tasks for a sync run within a serverless-safe time budget.
 * Saves progress after every task so it can resume cleanly after timeouts or 429s.
 */
export async function processSyncRunSlice(
  syncRunId: string,
  timeBudgetMs: number = DEFAULT_TIME_BUDGET_MS
): Promise<SyncRunRow> {
  const db = createSupabaseAdminClient();
  const deadline = Date.now() + timeBudgetMs;

  const runRes = await db
    .from("sync_runs")
    .select("*")
    .eq("id", syncRunId)
    .single<SyncRunRow>();

  if (runRes.error || !runRes.data) {
    throw new Error("Sync run not found.");
  }

  let run = runRes.data;
  if (
    run.status === "completed" ||
    run.status === "completed_with_errors" ||
    run.status === "failed"
  ) {
    return run;
  }

  // Acquire short lease so two requests do not execute the same run simultaneously
  const nowIso = new Date().toISOString();
  if (
    run.status === "running" &&
    run.lease_expires_at &&
    Date.parse(run.lease_expires_at) > Date.now()
  ) {
    return run;
  }

  const leaseUntil = new Date(Date.now() + LEASE_DURATION_MS).toISOString();
  await db
    .from("sync_runs")
    .update({ status: "running", lease_expires_at: leaseUntil, next_retry_at: null })
    .eq("id", run.id);

  const progress: SyncProgress = { ...(run.progress as SyncProgress) };
  let errors: SyncErrorEntry[] = Array.isArray(run.errors) ? [...run.errors] : [];
  let itemsSynced = run.items_synced;

  // Load all connections once for this slice (in-memory only, never returned!)
  const { data: allConnsRaw } = await db
    .from("figma_connections")
    .select(
      "id, admin_user_id, label, team_id, encrypted_token, token_expires_at, token_status, rate_limit_reset_at"
    );
  const allConnections = (allConnsRaw ?? []) as ConnectionRecord[];

  // Recover any stale `running` tasks left behind if a previous serverless worker crashed
  await db
    .from("sync_tasks")
    .update({ status: "pending" })
    .eq("sync_run_id", run.id)
    .eq("status", "running");

  let waitingUntilIso: string | null = null;

  while (Date.now() < deadline) {
    const taskRes = await db
      .from("sync_tasks")
      .select("*")
      .eq("sync_run_id", run.id)
      .eq("status", "pending")
      .lte("available_at", new Date().toISOString())
      .order("task_type", { ascending: true })
      .order("depth", { ascending: true })
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle<SyncTaskRow>();

    const task = taskRes.data;
    if (!task) {
      // Check if there are pending tasks scheduled in the future (waiting on Retry-After)
      const futureRes = await db
        .from("sync_tasks")
        .select("available_at")
        .eq("sync_run_id", run.id)
        .eq("status", "pending")
        .order("available_at", { ascending: true })
        .limit(1)
        .maybeSingle<{ available_at: string }>();

      if (futureRes.data) {
        waitingUntilIso = futureRes.data.available_at;
      }
      break;
    }

    await db
      .from("sync_tasks")
      .update({ status: "running", attempts: task.attempts + 1 })
      .eq("id", task.id);

    // Thumbnail caching does not require a Figma PAT
    if (task.task_type === "cache_thumbnail") {
      try {
        await cacheFileThumbnail(db, task.target_id);
        await db
          .from("sync_tasks")
          .update({ status: "done", last_error: null })
          .eq("id", task.id);
      } catch (err) {
        await db
          .from("sync_tasks")
          .update({
            status: "skipped",
            last_error: sanitizeErrorMessage(err),
          })
          .eq("id", task.id);
      }
      continue;
    }

    // Determine candidate connections for this task
    let candidates: ConnectionRecord[];
    if (task.task_type === "list_team_folders") {
      candidates = allConnections.filter((c) => c.team_id === task.target_id);
    } else {
      // Prefer connections recorded in folder_connections with access, falling back to same team
      const folderRow = await db
        .from("folders")
        .select("id, team_id")
        .eq("figma_folder_id", task.target_id)
        .maybeSingle<{ id: string; team_id: string }>();

      if (folderRow.data) {
        const fcRes = await db
          .from("folder_connections")
          .select("connection_id, has_access")
          .eq("folder_id", folderRow.data.id)
          .eq("has_access", true);
        const preferredIds = new Set((fcRes.data ?? []).map((r) => r.connection_id as string));
        const direct = allConnections.filter((c) => preferredIds.has(c.id));
        const sameTeam = allConnections.filter(
          (c) => c.team_id === folderRow.data!.team_id && !preferredIds.has(c.id)
        );
        candidates = [...direct, ...sameTeam];
      } else {
        candidates = allConnections;
      }
    }

    const picked = pickConnection(
      candidates,
      task.attempted_connection_ids ?? [],
      task.preferred_connection_id
    );

    if (!picked.connection) {
      if (picked.earliestRetryAt) {
        // Every remaining usable connection is currently rate-limited
        await db
          .from("sync_tasks")
          .update({ status: "pending", available_at: picked.earliestRetryAt })
          .eq("id", task.id);
        waitingUntilIso = picked.earliestRetryAt;
        continue;
      }

      // No usable connections left for this task
      const msg =
        task.last_error ??
        "No active admin token has access to this Figma resource.";
      progress.has_403_or_partial = true;
      progress.folder_fetch_errors = (progress.folder_fetch_errors ?? 0) + 1;
      errors = pushError(errors, {
        at: new Date().toISOString(),
        task_type: task.task_type,
        target_id: task.target_id,
        status_code: task.last_status_code ?? undefined,
        message: msg,
      });
      await db
        .from("sync_tasks")
        .update({ status: "failed", last_error: msg })
        .eq("id", task.id);
      continue;
    }

    const conn = picked.connection;
    let plaintextToken: string;
    try {
      plaintextToken = decryptToken(conn.encrypted_token);
    } catch (err) {
      const msg = sanitizeErrorMessage(err);
      await db
        .from("figma_connections")
        .update({ last_error: `Token decryption failed: ${msg}` })
        .eq("id", conn.id);
      await db
        .from("sync_tasks")
        .update({
          status: "pending",
          attempted_connection_ids: [...(task.attempted_connection_ids ?? []), conn.id],
          last_error: msg,
        })
        .eq("id", task.id);
      continue;
    }

    // Dispatch Figma REST API v2 call
    if (task.task_type === "list_team_folders") {
      const apiRes = await listTeamFolders(task.target_id, plaintextToken);
      if (!apiRes.ok) {
        const outcome = await handleApiFailure({
          db,
          task,
          conn,
          apiRes,
          errors,
          progress,
        });
        errors = outcome.errors;
        if (outcome.waitingUntil) waitingUntilIso = outcome.waitingUntil;
        continue;
      }

      const folders = Array.isArray(apiRes.data.folders) ? apiRes.data.folders : [];
      const syncedNow = new Date().toISOString();

      await db
        .from("figma_connections")
        .update({ last_error: null, last_checked_at: syncedNow, last_synced_at: syncedNow })
        .eq("id", conn.id);

      // Load existing folders for this team to preserve selection, visibility, and sort_order
      const { data: existingRows } = await db
        .from("folders")
        .select("id, figma_folder_id, is_selected, is_visible, sort_order")
        .eq("team_id", task.target_id);
      const existingByFigmaId = new Map(
        (existingRows ?? []).map((r) => [r.figma_folder_id as string, r])
      );

      let maxSort = Math.max(
        -1,
        ...(existingRows ?? []).map((r) => (r.sort_order as number) ?? 0)
      );

      const newTasks: Array<Record<string, unknown>> = [];
      const seenHere: string[] = [];

      for (const f of folders) {
        seenHere.push(f.id);
        const existing = existingByFigmaId.get(f.id);
        const upsertPayload = {
          figma_folder_id: f.id,
          team_id: task.target_id,
          parent_folder_id: null,
          parent_figma_folder_id: null,
          root_folder_id: null,
          depth: 0,
          name: f.name,
          sharing_audience_control: f.sharing_audience_control ?? null,
          is_selected: existing ? (existing.is_selected as boolean) : false,
          is_visible: existing ? (existing.is_visible as boolean) : false,
          sort_order: existing ? (existing.sort_order as number) : ++maxSort,
          figma_created_at: f.created_at ?? null,
          last_synced_at: syncedNow,
          archived_at: null,
        };

        const upserted = await db
          .from("folders")
          .upsert(upsertPayload, { onConflict: "figma_folder_id" })
          .select("id, is_selected, is_visible")
          .single<{ id: string; is_selected: boolean; is_visible: boolean }>();

        if (upserted.data) {
          itemsSynced += 1;
          await db.from("folder_connections").upsert(
            {
              folder_id: upserted.data.id,
              connection_id: conn.id,
              team_id: task.target_id,
              has_access: true,
              last_access_error: null,
              last_seen_at: syncedNow,
            },
            { onConflict: "folder_id,connection_id" }
          );

          // Only traverse subfolders & files for folders an admin chose to show
          if (upserted.data.is_selected || upserted.data.is_visible) {
            newTasks.push(
              {
                sync_run_id: run.id,
                task_type: "list_subfolders",
                target_id: f.id,
                parent_figma_folder_id: null,
                root_figma_folder_id: f.id,
                depth: 0,
                preferred_connection_id: conn.id,
                status: "pending",
              },
              {
                sync_run_id: run.id,
                task_type: "list_folder_files",
                target_id: f.id,
                parent_figma_folder_id: null,
                root_figma_folder_id: f.id,
                depth: 0,
                preferred_connection_id: conn.id,
                status: "pending",
              }
            );
          }
        }
      }

      if (newTasks.length > 0) {
        await db.from("sync_tasks").upsert(newTasks, {
          onConflict: "sync_run_id,task_type,target_id",
          ignoreDuplicates: true,
        });
      }

      progress.seen_folder_ids = appendUniqueMany(progress.seen_folder_ids, seenHere);
      progress.teams_completed = appendUnique(progress.teams_completed, task.target_id);
      progress.last_message = `Listed ${folders.length} top-level folder(s) for team ${task.target_id}.`;

      await db
        .from("sync_tasks")
        .update({ status: "done", last_error: null, result_meta: { count: folders.length } })
        .eq("id", task.id);
    } else if (task.task_type === "list_subfolders") {
      const apiRes = await listSubfolders(task.target_id, plaintextToken);
      if (!apiRes.ok) {
        const outcome = await handleApiFailure({
          db,
          task,
          conn,
          apiRes,
          errors,
          progress,
        });
        errors = outcome.errors;
        if (outcome.waitingUntil) waitingUntilIso = outcome.waitingUntil;
        continue;
      }

      const subfolders = Array.isArray(apiRes.data.folders) ? apiRes.data.folders : [];
      const syncedNow = new Date().toISOString();

      const parentRow = await db
        .from("folders")
        .select("id, team_id, root_folder_id, depth, is_selected, is_visible")
        .eq("figma_folder_id", task.target_id)
        .single<{
          id: string;
          team_id: string;
          root_folder_id: string | null;
          depth: number;
          is_selected: boolean;
          is_visible: boolean;
        }>();

      if (parentRow.data) {
        const rootUuid = parentRow.data.root_folder_id ?? parentRow.data.id;
        const rootFigmaId = task.root_figma_folder_id ?? task.target_id;
        const inheritVisible = parentRow.data.is_visible || parentRow.data.is_selected;

        const { data: existingSubs } = await db
          .from("folders")
          .select("figma_folder_id, sort_order")
          .eq("parent_folder_id", parentRow.data.id);
        const existingSort = new Map(
          (existingSubs ?? []).map((r) => [r.figma_folder_id as string, r.sort_order as number])
        );
        let maxSort = Math.max(-1, ...(existingSubs ?? []).map((r) => (r.sort_order as number) ?? 0));

        const nextTasks: Array<Record<string, unknown>> = [];
        const seenHere: string[] = [];

        for (const sf of subfolders) {
          seenHere.push(sf.id);
          const nextDepth = Math.min(parentRow.data.depth + 1, MAX_NESTING_DEPTH);
          const upserted = await db
            .from("folders")
            .upsert(
              {
                figma_folder_id: sf.id,
                team_id: parentRow.data.team_id,
                parent_folder_id: parentRow.data.id,
                parent_figma_folder_id: task.target_id,
                root_folder_id: rootUuid,
                depth: nextDepth,
                name: sf.name,
                sharing_audience_control: sf.sharing_audience_control ?? null,
                is_visible: inheritVisible,
                sort_order: existingSort.get(sf.id) ?? ++maxSort,
                figma_created_at: sf.created_at ?? null,
                last_synced_at: syncedNow,
                archived_at: null,
              },
              { onConflict: "figma_folder_id" }
            )
            .select("id")
            .single<{ id: string }>();

          if (upserted.data) {
            itemsSynced += 1;
            await db.from("folder_connections").upsert(
              {
                folder_id: upserted.data.id,
                connection_id: conn.id,
                team_id: parentRow.data.team_id,
                has_access: true,
                last_access_error: null,
                last_seen_at: syncedNow,
              },
              { onConflict: "folder_id,connection_id" }
            );

            // Subfolders created later inside a chosen folder appear automatically!
            if (inheritVisible) {
              nextTasks.push({
                sync_run_id: run.id,
                task_type: "list_folder_files",
                target_id: sf.id,
                parent_figma_folder_id: task.target_id,
                root_figma_folder_id: rootFigmaId,
                depth: nextDepth,
                preferred_connection_id: conn.id,
                status: "pending",
              });
              if (nextDepth < MAX_NESTING_DEPTH) {
                nextTasks.push({
                  sync_run_id: run.id,
                  task_type: "list_subfolders",
                  target_id: sf.id,
                  parent_figma_folder_id: task.target_id,
                  root_figma_folder_id: rootFigmaId,
                  depth: nextDepth,
                  preferred_connection_id: conn.id,
                  status: "pending",
                });
              }
            }
          }
        }

        if (nextTasks.length > 0) {
          await db.from("sync_tasks").upsert(nextTasks, {
            onConflict: "sync_run_id,task_type,target_id",
            ignoreDuplicates: true,
          });
        }

        progress.seen_folder_ids = appendUniqueMany(progress.seen_folder_ids, seenHere);
        progress.last_message = `Found ${subfolders.length} subfolder(s) inside folder ${task.target_id}.`;
      }

      await db
        .from("sync_tasks")
        .update({ status: "done", last_error: null, result_meta: { count: subfolders.length } })
        .eq("id", task.id);
    } else if (task.task_type === "list_folder_files") {
      const apiRes = await listFolderFiles(task.target_id, plaintextToken);
      if (!apiRes.ok) {
        const outcome = await handleApiFailure({
          db,
          task,
          conn,
          apiRes,
          errors,
          progress,
        });
        errors = outcome.errors;
        if (outcome.waitingUntil) waitingUntilIso = outcome.waitingUntil;
        continue;
      }

      const files = Array.isArray(apiRes.data.files) ? apiRes.data.files : [];
      const syncedNow = new Date().toISOString();

      const folderRow = await db
        .from("folders")
        .select("id")
        .eq("figma_folder_id", task.target_id)
        .maybeSingle<{ id: string }>();

      if (folderRow.data) {
        const { data: existingFiles } = await db
          .from("files")
          .select("file_key, sort_order, folder_id")
          .eq("folder_id", folderRow.data.id);
        const existingSort = new Map(
          (existingFiles ?? []).map((r) => [r.file_key as string, r.sort_order as number])
        );
        let maxSort = Math.max(-1, ...(existingFiles ?? []).map((r) => (r.sort_order as number) ?? 0));

        const seenHere: string[] = [];
        const thumbTasks: Array<Record<string, unknown>> = [];

        for (const file of files) {
          seenHere.push(file.key);
          const upserted = await db
            .from("files")
            .upsert(
              {
                file_key: file.key,
                folder_id: folderRow.data.id,
                figma_folder_id: task.target_id,
                name: file.name,
                editor_type: normalizeEditorType(file.editor_type),
                thumbnail_url: file.thumbnail_url ?? null,
                thumbnail_updated_at: file.thumbnail_url ? syncedNow : null,
                last_modified: file.last_modified ?? null,
                sort_order: existingSort.get(file.key) ?? ++maxSort,
                is_branch: false,
                parent_file_key: null,
                last_synced_at: syncedNow,
                archived_at: null,
              },
              { onConflict: "file_key" }
            )
            .select("file_key")
            .single();

          if (upserted.data) {
            itemsSynced += 1;
            if (file.thumbnail_url) {
              thumbTasks.push({
                sync_run_id: run.id,
                task_type: "cache_thumbnail",
                target_id: file.key,
                depth: task.depth,
                status: "pending",
              });
            }
          }
        }

        if (thumbTasks.length > 0) {
          await db.from("sync_tasks").upsert(thumbTasks, {
            onConflict: "sync_run_id,task_type,target_id",
            ignoreDuplicates: true,
          });
        }

        progress.seen_file_keys = appendUniqueMany(progress.seen_file_keys, seenHere);
        progress.last_message = `Synced ${files.length} file(s) from folder ${apiRes.data.name ?? task.target_id}.`;
      }

      await db
        .from("sync_tasks")
        .update({ status: "done", last_error: null, result_meta: { count: files.length } })
        .eq("id", task.id);
    }

    // Periodically persist progress after each completed task
    await updateRunCounters(db, run.id, progress, errors, itemsSynced, 0, "running");
  }

  // Recompute task counts and determine final or intermediate run state
  const { data: allTasks } = await db
    .from("sync_tasks")
    .select("task_type, status")
    .eq("sync_run_id", run.id);

  const taskRows = (allTasks ?? []) as Array<{ task_type: string; status: string }>;
  const pendingCount = taskRows.filter((t) => t.status === "pending" || t.status === "running").length;
  const doneCount = taskRows.filter((t) => t.status === "done" || t.status === "skipped").length;
  const failedCount = taskRows.filter((t) => t.status === "failed").length;
  const corePending = taskRows.filter(
    (t) =>
      t.task_type !== "cache_thumbnail" && (t.status === "pending" || t.status === "running")
  ).length;

  let itemsArchived = run.items_archived;
  let finalStatus: SyncRunRow["status"] = "running";
  let finishedAt: string | null = null;
  let nextRetryAt: string | null = null;

  if (pendingCount > 0) {
    if (waitingUntilIso) {
      finalStatus = "waiting_rate_limit";
      nextRetryAt = waitingUntilIso;
      progress.last_message = `Paused for Figma rate limit until ${new Date(waitingUntilIso).toLocaleTimeString("en-US")}.`;
    } else {
      finalStatus = "paused";
      progress.last_message = `Saved progress (${doneCount}/${taskRows.length} tasks done). Resume to continue.`;
    }
  } else {
    // Only archive missing items after a COMPLETE, error-free sync!
    const activeTeams = new Set(
      allConnections
        .filter((c) => c.token_status === "active" && daysUntilDate(c.token_expires_at) >= 0)
        .map((c) => c.team_id)
    );
    const coreFailedCount = taskRows.filter(
      (t) => t.task_type !== "cache_thumbnail" && t.status === "failed"
    ).length;

    const canArchive = shouldArchiveMissingItems({
      allCoreTasksDone: corePending === 0,
      failedTasksCount: coreFailedCount,
      hasAccessDeniedOrPartialError: Boolean(progress.has_403_or_partial),
      seenTeamsCount: (progress.teams_completed ?? []).length,
      activeTeamsCount: activeTeams.size,
    });

    if (canArchive) {
      const seenFolders = new Set(progress.seen_folder_ids ?? []);
      const seenFiles = new Set(progress.seen_file_keys ?? []);
      const archivedTimestamp = new Date().toISOString();

      // Archive visible folders that disappeared from Figma
      const { data: visibleFolders } = await db
        .from("folders")
        .select("id, figma_folder_id")
        .eq("is_visible", true)
        .is("archived_at", null);

      const missingFolderIds = (visibleFolders ?? [])
        .filter((f) => !seenFolders.has(f.figma_folder_id as string))
        .map((f) => f.id as string);

      if (missingFolderIds.length > 0) {
        await db
          .from("folders")
          .update({ archived_at: archivedTimestamp })
          .in("id", missingFolderIds);
        itemsArchived += missingFolderIds.length;
      }

      // Archive files in visible folders that disappeared from Figma
      const { data: activeFiles } = await db
        .from("files")
        .select("id, file_key, folder_id")
        .is("archived_at", null);

      const visibleFolderIdSet = new Set(
        (visibleFolders ?? []).map((f) => f.id as string)
      );

      const missingFileIds = (activeFiles ?? [])
        .filter(
          (f) =>
            f.folder_id &&
            visibleFolderIdSet.has(f.folder_id as string) &&
            !seenFiles.has(f.file_key as string)
        )
        .map((f) => f.id as string);

      if (missingFileIds.length > 0) {
        await db
          .from("files")
          .update({ archived_at: archivedTimestamp })
          .in("id", missingFileIds);
        itemsArchived += missingFileIds.length;
      }
    }

    finishedAt = new Date().toISOString();
    finalStatus =
      failedCount > 0 || progress.has_403_or_partial
        ? doneCount === 0
          ? "failed"
          : "completed_with_errors"
        : "completed";
    progress.last_message =
      finalStatus === "completed"
        ? `Sync complete — ${itemsSynced} item(s) refreshed${itemsArchived > 0 ? `, ${itemsArchived} archived` : ""}.`
        : `Sync finished with ${failedCount} error(s). Nothing was archived.`;
  }

  const updatedRun = await db
    .from("sync_runs")
    .update({
      status: finalStatus,
      total_tasks: taskRows.length,
      completed_tasks: doneCount,
      failed_tasks: failedCount,
      items_synced: itemsSynced,
      items_archived: itemsArchived,
      progress,
      errors,
      next_retry_at: nextRetryAt,
      finished_at: finishedAt,
      lease_expires_at: null,
    })
    .eq("id", run.id)
    .select("*")
    .single<SyncRunRow>();

  run = updatedRun.data ?? run;
  // Silence unused variable warning on nowIso
  void nowIso;
  return run;
}

async function handleApiFailure(params: {
  db: ReturnType<typeof createSupabaseAdminClient>;
  task: SyncTaskRow;
  conn: ConnectionRecord;
  apiRes: Extract<Awaited<ReturnType<typeof listTeamFolders>>, { ok: false }>;
  errors: SyncErrorEntry[];
  progress: SyncProgress;
}): Promise<{ errors: SyncErrorEntry[]; waitingUntil: string | null }> {
  const { db, task, conn, apiRes, progress } = params;
  let errors = params.errors;

  if (apiRes.kind === "rate_limited") {
    const retrySec = apiRes.rateLimit?.retryAfterSeconds ?? 60;
    const retryAt = new Date(Date.now() + retrySec * 1000).toISOString();
    await db
      .from("figma_connections")
      .update({
        rate_limit_reset_at: retryAt,
        last_error: apiRes.message,
      })
      .eq("id", conn.id);
    // Keep this connection eligible after `retryAt`
    await db
      .from("sync_tasks")
      .update({
        status: "pending",
        available_at: retryAt,
        last_error: apiRes.message,
        last_status_code: 429,
      })
      .eq("id", task.id);

    errors = pushError(errors, {
      at: new Date().toISOString(),
      task_type: task.task_type,
      target_id: task.target_id,
      status_code: 429,
      message: apiRes.message,
    });
    return { errors, waitingUntil: retryAt };
  }

  if (apiRes.kind === "unauthorized") {
    await db
      .from("figma_connections")
      .update({
        token_status: "invalid",
        last_error: apiRes.message,
        last_checked_at: new Date().toISOString(),
      })
      .eq("id", conn.id);
    // Try another admin's token!
    await db
      .from("sync_tasks")
      .update({
        status: "pending",
        attempted_connection_ids: [...(task.attempted_connection_ids ?? []), conn.id],
        last_error: apiRes.message,
        last_status_code: 401,
      })
      .eq("id", task.id);
    return { errors, waitingUntil: null };
  }

  if (apiRes.kind === "forbidden") {
    // 403 means NO ACCESS — NEVER deleted/archived! Mark and fail over to another admin's token.
    progress.has_403_or_partial = true;
    await db
      .from("figma_connections")
      .update({
        last_error: apiRes.message,
        last_checked_at: new Date().toISOString(),
      })
      .eq("id", conn.id);

    if (task.task_type !== "list_team_folders") {
      const folderRow = await db
        .from("folders")
        .select("id")
        .eq("figma_folder_id", task.target_id)
        .maybeSingle<{ id: string }>();
      if (folderRow.data) {
        await db
          .from("folder_connections")
          .update({ has_access: false, last_access_error: apiRes.message })
          .eq("folder_id", folderRow.data.id)
          .eq("connection_id", conn.id);
      }
    }

    await db
      .from("sync_tasks")
      .update({
        status: "pending",
        attempted_connection_ids: [...(task.attempted_connection_ids ?? []), conn.id],
        last_error: apiRes.message,
        last_status_code: 403,
      })
      .eq("id", task.id);
    return { errors, waitingUntil: null };
  }

  // Network error or 5xx — mark partial so nothing is ever archived, retry with backoff
  progress.has_403_or_partial = true;
  errors = pushError(errors, {
    at: new Date().toISOString(),
    task_type: task.task_type,
    target_id: task.target_id,
    status_code: apiRes.status,
    message: apiRes.message,
  });

  if (task.attempts + 1 < task.max_attempts && (apiRes.kind === "network_error" || (apiRes.status ?? 0) >= 500)) {
    const backoffSec = Math.min(300, 15 * 2 ** task.attempts);
    const retryAt = new Date(Date.now() + backoffSec * 1000).toISOString();
    await db
      .from("sync_tasks")
      .update({
        status: "pending",
        available_at: retryAt,
        last_error: apiRes.message,
        last_status_code: apiRes.status ?? null,
      })
      .eq("id", task.id);
    return { errors, waitingUntil: retryAt };
  }

  await db
    .from("sync_tasks")
    .update({
      status: "failed",
      last_error: apiRes.message,
      last_status_code: apiRes.status ?? null,
    })
    .eq("id", task.id);
  return { errors, waitingUntil: null };
}

async function updateRunCounters(
  db: ReturnType<typeof createSupabaseAdminClient>,
  runId: string,
  progress: SyncProgress,
  errors: SyncErrorEntry[],
  itemsSynced: number,
  itemsArchived: number,
  status: SyncRunRow["status"]
) {
  const { data: tasks } = await db
    .from("sync_tasks")
    .select("status")
    .eq("sync_run_id", runId);
  const rows = tasks ?? [];
  const completed = rows.filter((t) => t.status === "done" || t.status === "skipped").length;
  const failed = rows.filter((t) => t.status === "failed").length;

  await db
    .from("sync_runs")
    .update({
      status,
      total_tasks: rows.length,
      completed_tasks: completed,
      failed_tasks: failed,
      items_synced: itemsSynced,
      items_archived: itemsArchived,
      progress,
      errors,
    })
    .eq("id", runId);
}

/** Downloads a Figma thumbnail into the private `thumbnails` Supabase Storage bucket. */
async function cacheFileThumbnail(
  db: ReturnType<typeof createSupabaseAdminClient>,
  fileKey: string
): Promise<void> {
  const { data: file } = await db
    .from("files")
    .select("thumbnail_url")
    .eq("file_key", fileKey)
    .maybeSingle<{ thumbnail_url: string | null }>();

  if (!file?.thumbnail_url) return;

  const res = await fetch(file.thumbnail_url, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return;

  const contentType = res.headers.get("content-type") ?? "image/png";
  if (!contentType.startsWith("image/")) return;

  const arrayBuffer = await res.arrayBuffer();
  if (arrayBuffer.byteLength === 0 || arrayBuffer.byteLength > 2 * 1024 * 1024) return;

  const ext = contentType.includes("jpeg")
    ? "jpg"
    : contentType.includes("webp")
      ? "webp"
      : contentType.includes("gif")
        ? "gif"
        : "png";
  const storagePath = `${fileKey}.${ext}`;

  const upload = await db.storage
    .from("thumbnails")
    .upload(storagePath, arrayBuffer, {
      contentType,
      upsert: true,
    });

  if (!upload.error) {
    await db
      .from("files")
      .update({
        thumbnail_storage_path: storagePath,
        thumbnail_updated_at: new Date().toISOString(),
      })
      .eq("file_key", fileKey);
  }
}
