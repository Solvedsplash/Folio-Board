import "server-only";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { daysUntilDate } from "@/lib/utils";
import type {
  BoardColumn,
  BoardData,
  BoardFileItem,
  BoardSubfolderNode,
  FileRow,
  FolderRow,
  SyncRunRow,
} from "@/types/database";

export interface TeamOverviewItem {
  team_id: string;
  team_name: string;
  visible_folder_count: number;
  total_folder_count: number;
  file_count: number;
  note_count: number;
  last_synced_at: string | null;
  has_expiring_token: boolean;
  has_expired_token: boolean;
}

export interface TeamsOverviewData {
  teams: TeamOverviewItem[];
  has_connections: boolean;
  last_successful_sync_at: string | null;
  active_sync_run: SyncRunRow | null;
}

/**
 * Loads the Teams Directory for the home page: one summary card per Figma team.
 */
export async function loadTeamsOverview(): Promise<TeamsOverviewData> {
  const db = createSupabaseAdminClient();

  const [connsRes, foldersRes, filesRes, notesRes, runsRes] = await Promise.all([
    db
      .from("figma_connections")
      .select("team_id, label, token_expires_at, token_status, last_synced_at"),
    db
      .from("folders")
      .select("id, figma_folder_id, team_id, is_visible, is_selected, parent_folder_id")
      .is("archived_at", null),
    db
      .from("files")
      .select("id, file_key, folder_id")
      .is("archived_at", null),
    db.from("notes").select("target_type, target_figma_id"),
    db
      .from("sync_runs")
      .select("*")
      .order("started_at", { ascending: false })
      .limit(10),
  ]);

  const noteCounts = new Map<string, number>();
  for (const n of notesRes.data ?? []) {
    const key = `${n.target_type}:${n.target_figma_id}`;
    noteCounts.set(key, (noteCounts.get(key) ?? 0) + 1);
  }

  const conns = (connsRes.data ?? []) as Array<{
    team_id: string;
    label: string;
    token_expires_at: string;
    token_status: string;
    last_synced_at: string | null;
  }>;

  const folders = (foldersRes.data ?? []) as Array<{
    id: string;
    figma_folder_id: string;
    team_id: string;
    is_visible: boolean;
    is_selected: boolean;
    parent_folder_id: string | null;
  }>;

  const files = (filesRes.data ?? []) as Array<{
    id: string;
    file_key: string;
    folder_id: string | null;
  }>;

  const folderTeamMap = new Map<string, { team_id: string; is_visible: boolean }>();
  for (const f of folders) {
    folderTeamMap.set(f.id, { team_id: f.team_id, is_visible: f.is_visible });
  }

  const teamMap = new Map<string, TeamOverviewItem>();

  function ensureTeam(teamId: string, name?: string): TeamOverviewItem {
    let item = teamMap.get(teamId);
    if (!item) {
      item = {
        team_id: teamId,
        team_name: name || `Team ${teamId}`,
        visible_folder_count: 0,
        total_folder_count: 0,
        file_count: 0,
        note_count: 0,
        last_synced_at: null,
        has_expiring_token: false,
        has_expired_token: false,
      };
      teamMap.set(teamId, item);
    } else if (name && item.team_name.startsWith("Team ")) {
      item.team_name = name;
    }
    return item;
  }

  for (const c of conns) {
    const item = ensureTeam(c.team_id, c.label);
    const days = daysUntilDate(c.token_expires_at);
    if (days < 0 || c.token_status === "expired" || c.token_status === "invalid") {
      item.has_expired_token = true;
    } else if (days <= 14) {
      item.has_expiring_token = true;
    }
    if (
      c.last_synced_at &&
      (!item.last_synced_at || c.last_synced_at > item.last_synced_at)
    ) {
      item.last_synced_at = c.last_synced_at;
    }
  }

  for (const f of folders) {
    const item = ensureTeam(f.team_id);
    if (!f.parent_folder_id) {
      item.total_folder_count += 1;
      if (f.is_visible) {
        item.visible_folder_count += 1;
      }
    }
    if (f.is_visible) {
      item.note_count += noteCounts.get(`folder:${f.figma_folder_id}`) ?? 0;
    }
  }

  for (const file of files) {
    if (!file.folder_id) continue;
    const folderInfo = folderTeamMap.get(file.folder_id);
    if (!folderInfo || !folderInfo.is_visible) continue;
    const item = ensureTeam(folderInfo.team_id);
    item.file_count += 1;
    item.note_count += noteCounts.get(`file:${file.file_key}`) ?? 0;
  }

  const runs = (runsRes.data ?? []) as SyncRunRow[];
  const lastSuccessful =
    runs.find((r) => r.status === "completed" || r.status === "completed_with_errors")
      ?.finished_at ?? null;
  const activeRun =
    runs.find((r) =>
      ["queued", "running", "waiting_rate_limit", "paused"].includes(r.status)
    ) ?? null;

  const teams = Array.from(teamMap.values()).sort((a, b) =>
    a.team_name.localeCompare(b.team_name)
  );

  return {
    teams,
    has_connections: conns.length > 0,
    last_successful_sync_at: lastSuccessful,
    active_sync_run: activeRun,
  };
}

/**
 * Loads the board tree from Postgres (optionally scoped to a single `teamId`).
 * Caller MUST have already verified the user is an active invited user.
 */
export async function loadBoardData(teamId?: string): Promise<BoardData & { team_name?: string }> {
  const db = createSupabaseAdminClient();

  const foldersQuery = db
    .from("folders")
    .select("*")
    .eq("is_visible", true)
    .is("archived_at", null)
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true });

  if (teamId) {
    foldersQuery.eq("team_id", teamId);
  }

  const connsQuery = db
    .from("figma_connections")
    .select("team_id, label, token_expires_at, token_status");

  if (teamId) {
    connsQuery.eq("team_id", teamId);
  }

  const [foldersRes, filesRes, notesRes, runsRes, connsRes] = await Promise.all([
    foldersQuery,
    db
      .from("files")
      .select("*")
      .is("archived_at", null)
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true }),
    db.from("notes").select("target_type, target_figma_id"),
    db
      .from("sync_runs")
      .select("*")
      .order("started_at", { ascending: false })
      .limit(10),
    connsQuery,
  ]);

  const folders = (foldersRes.data ?? []) as FolderRow[];
  const folderIdSet = new Set(folders.map((f) => f.id));
  const files = ((filesRes.data ?? []) as FileRow[]).filter(
    (f) => f.folder_id && folderIdSet.has(f.folder_id)
  );

  const noteCounts = new Map<string, number>();
  for (const n of notesRes.data ?? []) {
    const key = `${n.target_type}:${n.target_figma_id}`;
    noteCounts.set(key, (noteCounts.get(key) ?? 0) + 1);
  }

  const filesByFolder = new Map<string, BoardFileItem[]>();
  for (const f of files) {
    if (!f.folder_id) continue;
    const item: BoardFileItem = {
      ...f,
      note_count: noteCounts.get(`file:${f.file_key}`) ?? 0,
    };
    const arr = filesByFolder.get(f.folder_id) ?? [];
    arr.push(item);
    filesByFolder.set(f.folder_id, arr);
  }

  const childrenByParent = new Map<string, FolderRow[]>();
  const topLevelFolders: FolderRow[] = [];

  for (const folder of folders) {
    if (!folder.parent_folder_id) {
      topLevelFolders.push(folder);
    } else {
      const arr = childrenByParent.get(folder.parent_folder_id) ?? [];
      arr.push(folder);
      childrenByParent.set(folder.parent_folder_id, arr);
    }
  }

  function buildSubfolderNode(folder: FolderRow): BoardSubfolderNode {
    const directFiles = filesByFolder.get(folder.id) ?? [];
    const childFolders = (childrenByParent.get(folder.id) ?? []).map(buildSubfolderNode);
    return {
      ...folder,
      note_count: noteCounts.get(`folder:${folder.figma_folder_id}`) ?? 0,
      files: directFiles,
      subfolders: childFolders,
    };
  }

  function countFilesRecursive(node: BoardSubfolderNode): number {
    return (
      node.files.length +
      node.subfolders.reduce((sum, child) => sum + countFilesRecursive(child), 0)
    );
  }

  const columns: BoardColumn[] = topLevelFolders.map((folder) => {
    const directFiles = filesByFolder.get(folder.id) ?? [];
    const subfolders = (childrenByParent.get(folder.id) ?? []).map(buildSubfolderNode);
    const totalFileCount =
      directFiles.length + subfolders.reduce((sum, s) => sum + countFilesRecursive(s), 0);

    return {
      ...folder,
      note_count: noteCounts.get(`folder:${folder.figma_folder_id}`) ?? 0,
      files: directFiles,
      subfolders,
      total_file_count: totalFileCount,
    };
  });

  const runs = (runsRes.data ?? []) as SyncRunRow[];
  const lastSuccessful =
    runs.find((r) => r.status === "completed" || r.status === "completed_with_errors")
      ?.finished_at ?? null;
  const activeRun =
    runs.find((r) =>
      ["queued", "running", "waiting_rate_limit", "paused"].includes(r.status)
    ) ?? null;

  const conns = (connsRes.data ?? []) as Array<{
    team_id: string;
    label: string;
    token_expires_at: string;
    token_status: string;
  }>;
  let expiringCount = 0;
  let expiredCount = 0;
  for (const c of conns) {
    const days = daysUntilDate(c.token_expires_at);
    if (days < 0 || c.token_status === "expired" || c.token_status === "invalid") {
      expiredCount += 1;
    } else if (days <= 14) {
      expiringCount += 1;
    }
  }

  const teamName = teamId
    ? conns.find((c) => c.team_id === teamId)?.label ?? `Team ${teamId}`
    : undefined;

  return {
    columns,
    last_successful_sync_at: lastSuccessful,
    active_sync_run: activeRun,
    latest_sync_run: runs[0] ?? null,
    expiring_tokens_count: expiringCount,
    expired_tokens_count: expiredCount,
    has_connections: conns.length > 0,
    team_name: teamName,
  };
}
