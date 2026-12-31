export type UserRole = "admin" | "viewer";
export type UserStatus = "invited" | "active" | "removed";
export type LinkPreference = "ask" | "desktop" | "browser";
export type TokenStatus = "active" | "expired" | "invalid" | "revoked";
export type EditorType = "design" | "figjam" | "slides" | "unknown";
export type NoteTargetType = "folder" | "file";
export type SyncRunStatus =
  | "queued"
  | "running"
  | "waiting_rate_limit"
  | "paused"
  | "completed"
  | "completed_with_errors"
  | "failed";

export interface AppUser {
  id: string;
  auth_user_id: string | null;
  email: string;
  display_name: string | null;
  role: UserRole;
  status: UserStatus;
  link_preference: LinkPreference;
  invited_by: string | null;
  removed_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Public-safe projection of a Figma connection — NEVER includes encrypted_token. */
export interface SafeFigmaConnection {
  id: string;
  admin_user_id: string;
  label: string;
  team_id: string;
  token_fingerprint: string;
  token_expires_at: string;
  token_status: TokenStatus;
  last_error: string | null;
  last_checked_at: string | null;
  last_synced_at: string | null;
  rate_limit_reset_at: string | null;
  created_at: string;
  updated_at: string;
  owner_email?: string;
}

export interface FolderRow {
  id: string;
  figma_folder_id: string;
  team_id: string;
  parent_folder_id: string | null;
  parent_figma_folder_id: string | null;
  root_folder_id: string | null;
  depth: number;
  name: string;
  sharing_audience_control: string | null;
  is_selected: boolean;
  is_visible: boolean;
  sort_order: number;
  figma_created_at: string | null;
  last_synced_at: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface FileRow {
  id: string;
  file_key: string;
  folder_id: string | null;
  figma_folder_id: string;
  name: string;
  editor_type: EditorType;
  thumbnail_url: string | null;
  thumbnail_storage_path: string | null;
  thumbnail_updated_at: string | null;
  last_modified: string | null;
  sort_order: number;
  is_branch: boolean;
  parent_file_key: string | null;
  last_synced_at: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface NoteAuthorSummary {
  id: string;
  email: string;
  display_name: string | null;
  status: UserStatus;
}

export interface NoteRow {
  id: string;
  target_type: NoteTargetType;
  target_figma_id: string;
  author_id: string;
  body: string;
  version: number;
  created_at: string;
  updated_at: string;
  author?: NoteAuthorSummary;
}

export interface SyncErrorEntry {
  at: string;
  task_type: string;
  target_id: string;
  status_code?: number;
  message: string;
}

export interface SyncRunRow {
  id: string;
  status: SyncRunStatus;
  triggered_by: string | null;
  trigger_source: "manual" | "cron" | "connection_test";
  total_tasks: number;
  completed_tasks: number;
  failed_tasks: number;
  items_synced: number;
  items_archived: number;
  next_retry_at: string | null;
  progress: Record<string, unknown>;
  errors: SyncErrorEntry[];
  started_at: string;
  finished_at: string | null;
  lease_expires_at: string | null;
  created_at: string;
}

export interface BoardFileItem extends FileRow {
  note_count: number;
}

export interface BoardSubfolderNode extends FolderRow {
  note_count: number;
  files: BoardFileItem[];
  subfolders: BoardSubfolderNode[];
}

export interface BoardColumn extends FolderRow {
  note_count: number;
  files: BoardFileItem[];
  subfolders: BoardSubfolderNode[];
  total_file_count: number;
}

export interface BoardData {
  columns: BoardColumn[];
  last_successful_sync_at: string | null;
  active_sync_run: SyncRunRow | null;
  latest_sync_run: SyncRunRow | null;
  expiring_tokens_count: number;
  expired_tokens_count: number;
  has_connections: boolean;
}
