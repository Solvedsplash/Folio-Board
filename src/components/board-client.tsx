"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Clock,
  FolderOpen,
  GripHorizontal,
  KeyRound,
  Loader2,
  MessageSquareText,
  RefreshCw,
  Search,
  Shield,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { FileCard } from "@/components/file-card";
import { ConnectTokenModal } from "@/components/connect-token-modal";
import {
  FileLauncherDialog,
  openFigmaBrowserLink,
  triggerFigmaDesktopLink,
  type LaunchTarget,
} from "@/components/file-launcher-dialog";
import { NotesDrawer, type NotesTarget } from "@/components/notes-drawer";
import { cn, formatRelativeDate } from "@/lib/utils";
import type {
  AppUser,
  BoardColumn,
  BoardData,
  BoardFileItem,
  BoardSubfolderNode,
  LinkPreference,
  NoteTargetType,
  SyncRunRow,
} from "@/types/database";

type SortMode = "order" | "name" | "modified";

interface BoardClientProps {
  initialData: BoardData;
  currentUser: AppUser;
  teamId?: string;
  teamName?: string;
}

function sortFiles(files: BoardFileItem[], mode: SortMode): BoardFileItem[] {
  const copy = [...files];
  if (mode === "name") {
    copy.sort((a, b) => a.name.localeCompare(b.name));
  } else if (mode === "modified") {
    copy.sort((a, b) => {
      const ta = a.last_modified ? Date.parse(a.last_modified) : 0;
      const tb = b.last_modified ? Date.parse(b.last_modified) : 0;
      return tb - ta;
    });
  } else {
    copy.sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  }
  return copy;
}

function filterSubfolder(
  node: BoardSubfolderNode,
  query: string
): BoardSubfolderNode | null {
  if (!query) return node;
  const folderMatches = node.name.toLowerCase().includes(query);
  const matchingFiles = folderMatches
    ? node.files
    : node.files.filter((f) => f.name.toLowerCase().includes(query));
  const matchingSubfolders = node.subfolders
    .map((child) => filterSubfolder(child, query))
    .filter((child): child is BoardSubfolderNode => child !== null);

  if (!folderMatches && matchingFiles.length === 0 && matchingSubfolders.length === 0) {
    return null;
  }

  return {
    ...node,
    files: matchingFiles,
    subfolders: matchingSubfolders,
  };
}

function SubfolderGroup({
  node,
  isAdmin,
  sortMode,
  collapsed,
  onToggle,
  onOpenFileName,
  onOpenNotes,
  onOpenFolderNotes,
  depth = 0,
}: {
  node: BoardSubfolderNode;
  isAdmin: boolean;
  sortMode: SortMode;
  collapsed: Set<string>;
  onToggle: (id: string) => void;
  onOpenFileName: (file: BoardFileItem, e: React.MouseEvent) => void;
  onOpenNotes: (file: BoardFileItem) => void;
  onOpenFolderNotes: (folder: { figma_folder_id: string; name: string }) => void;
  depth?: number;
}) {
  const isCollapsed = collapsed.has(node.id);
  const sortedFiles = useMemo(() => sortFiles(node.files, sortMode), [node.files, sortMode]);
  const totalDirect = sortedFiles.length + node.subfolders.length;

  return (
    <div
      className={cn(
        "rounded-xl border border-[var(--border-subtle)]/90 bg-[var(--bg-canvas)]/55",
        depth > 0 && "mt-2"
      )}
    >
      <div className="flex items-center justify-between gap-1 px-2.5 py-2">
        <button
          type="button"
          onClick={() => onToggle(node.id)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs font-semibold text-[var(--text-primary)] cursor-pointer rounded"
          aria-expanded={!isCollapsed}
        >
          {isCollapsed ? (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-tertiary)]" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-tertiary)]" />
          )}
          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
          <span className="truncate">{node.name}</span>
          <span className="ml-0.5 text-[10px] font-medium text-[var(--text-tertiary)]">
            {totalDirect}
          </span>
        </button>

        <button
          type="button"
          onClick={() =>
            onOpenFolderNotes({ figma_folder_id: node.figma_folder_id, name: node.name })
          }
          className={cn(
            "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium cursor-pointer transition-colors",
            node.note_count > 0
              ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
              : "text-[var(--text-tertiary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          )}
          aria-label={`Open notes for subfolder ${node.name}`}
          title="Subfolder notes"
        >
          <MessageSquareText className="h-3 w-3" />
          {node.note_count > 0 ? node.note_count : null}
        </button>
      </div>

      {!isCollapsed ? (
        <div className="space-y-2.5 px-2.5 pb-2.5">
          {sortedFiles.length === 0 && node.subfolders.length === 0 ? (
            <p className="rounded-lg border border-dashed border-[var(--border-subtle)] py-3 text-center text-[11px] text-[var(--text-tertiary)]">
              Empty subfolder
            </p>
          ) : null}

          <SortableContext
            items={sortedFiles.map((f) => `file:${f.id}`)}
            strategy={verticalListSortingStrategy}
          >
            {sortedFiles.map((file) => (
              <FileCard
                key={file.id}
                file={file}
                isAdmin={isAdmin && sortMode === "order"}
                onOpenFileName={onOpenFileName}
                onOpenNotes={onOpenNotes}
              />
            ))}
          </SortableContext>

          {node.subfolders.map((child) => (
            <SubfolderGroup
              key={child.id}
              node={child}
              isAdmin={isAdmin}
              sortMode={sortMode}
              collapsed={collapsed}
              onToggle={onToggle}
              onOpenFileName={onOpenFileName}
              onOpenNotes={onOpenNotes}
              onOpenFolderNotes={onOpenFolderNotes}
              depth={depth + 1}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function SortableColumn({
  column,
  isAdmin,
  sortMode,
  collapsed,
  onToggleSubfolder,
  onOpenFileName,
  onOpenNotes,
  onOpenFolderNotes,
}: {
  column: BoardColumn;
  isAdmin: boolean;
  sortMode: SortMode;
  collapsed: Set<string>;
  onToggleSubfolder: (id: string) => void;
  onOpenFileName: (file: BoardFileItem, e: React.MouseEvent) => void;
  onOpenNotes: (file: BoardFileItem) => void;
  onOpenFolderNotes: (folder: { figma_folder_id: string; name: string }) => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: `col:${column.id}`,
    disabled: !isAdmin,
    data: { type: "column", columnId: column.id },
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const sortedDirectFiles = useMemo(
    () => sortFiles(column.files, sortMode),
    [column.files, sortMode]
  );

  return (
    <section
      ref={setNodeRef}
      style={style}
      aria-label={column.name}
      className={cn(
        "flex max-h-[calc(100vh-11.5rem)] w-[300px] sm:w-[320px] shrink-0 snap-start flex-col rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-column)]/90 transition-shadow",
        isDragging && "z-30 opacity-90 shadow-[var(--shadow-popover)] ring-2 ring-[var(--accent)]"
      )}
    >
      {/* Column header */}
      <div className="flex items-center justify-between gap-2 px-3.5 py-3">
        <div className="flex min-w-0 items-center gap-1.5">
          {isAdmin ? (
            <button
              type="button"
              {...attributes}
              {...listeners}
              aria-label={`Drag to reorder column ${column.name}`}
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--text-tertiary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-grab active:cursor-grabbing"
            >
              <GripHorizontal className="h-3.5 w-3.5" />
            </button>
          ) : null}
          <h2 className="truncate text-[13.5px] font-semibold tracking-tight text-[var(--text-primary)]">
            {column.name}
          </h2>
          <Badge variant="neutral" className="shrink-0">
            {column.total_file_count}
          </Badge>
        </div>

        <button
          type="button"
          onClick={() =>
            onOpenFolderNotes({
              figma_folder_id: column.figma_folder_id,
              name: column.name,
            })
          }
          className={cn(
            "inline-flex h-7 items-center gap-1 rounded-lg px-2 text-xs font-medium transition-colors cursor-pointer shrink-0",
            column.note_count > 0
              ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
              : "text-[var(--text-tertiary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
          )}
          aria-label={`Open notes for folder ${column.name}`}
          title="Folder notes"
        >
          <MessageSquareText className="h-3.5 w-3.5" />
          {column.note_count > 0 ? column.note_count : null}
        </button>
      </div>

      {/* Column cards & nested subfolders */}
      <div className="flex-1 overflow-y-auto board-scroll space-y-2.5 px-2.5 pb-3">
        {sortedDirectFiles.length === 0 && column.subfolders.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-strong)]/60 bg-[var(--bg-surface)]/40 px-4 py-8 text-center">
            <FolderOpen className="mx-auto h-6 w-6 text-[var(--text-tertiary)] opacity-60 mb-1.5" />
            <p className="text-xs font-medium text-[var(--text-secondary)]">
              This folder is empty
            </p>
            <p className="mt-0.5 text-[11px] text-[var(--text-tertiary)]">
              New files or subfolders appear after sync.
            </p>
          </div>
        ) : null}

        <SortableContext
          items={sortedDirectFiles.map((f) => `file:${f.id}`)}
          strategy={verticalListSortingStrategy}
        >
          {sortedDirectFiles.map((file) => (
            <FileCard
              key={file.id}
              file={file}
              isAdmin={isAdmin && sortMode === "order"}
              onOpenFileName={onOpenFileName}
              onOpenNotes={onOpenNotes}
            />
          ))}
        </SortableContext>

        {column.subfolders.map((sub) => (
          <SubfolderGroup
            key={sub.id}
            node={sub}
            isAdmin={isAdmin}
            sortMode={sortMode}
            collapsed={collapsed}
            onToggle={onToggleSubfolder}
            onOpenFileName={onOpenFileName}
            onOpenNotes={onOpenNotes}
            onOpenFolderNotes={onOpenFolderNotes}
          />
        ))}
      </div>
    </section>
  );
}

export function BoardClient({
  initialData,
  currentUser,
  teamId,
  teamName,
}: BoardClientProps) {
  const isAdmin = currentUser.role === "admin";
  const [columns, setColumns] = useState<BoardColumn[]>(initialData.columns);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(
    initialData.last_successful_sync_at
  );
  const [activeRun, setActiveRun] = useState<SyncRunRow | null>(
    initialData.active_sync_run
  );
  const [syncing, setSyncing] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [sortMode, setSortMode] = useState<SortMode>("order");
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  const [linkPref, setLinkPref] = useState<LinkPreference>(
    currentUser.link_preference
  );
  const [launchTarget, setLaunchTarget] = useState<LaunchTarget | null>(null);
  const [desktopFallback, setDesktopFallback] = useState<LaunchTarget | null>(null);
  const [notesTarget, setNotesTarget] = useState<NotesTarget | null>(null);
  // Prompt admins immediately after sign-in if no Figma connection exists yet.
  // Viewers never see this modal or button.
  const [onboardingTokenOpen, setOnboardingTokenOpen] = useState(
    () => isAdmin && !initialData.has_connections
  );
  const [hasConnections, setHasConnections] = useState(initialData.has_connections);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredColumns = useMemo(() => {
    if (!normalizedQuery) return columns;
    return columns
      .map((col) => {
        const colMatches = col.name.toLowerCase().includes(normalizedQuery);
        const matchingFiles = colMatches
          ? col.files
          : col.files.filter((f) => f.name.toLowerCase().includes(normalizedQuery));
        const matchingSubs = col.subfolders
          .map((sub) => filterSubfolder(sub, normalizedQuery))
          .filter((sub): sub is BoardSubfolderNode => sub !== null);

        if (!colMatches && matchingFiles.length === 0 && matchingSubs.length === 0) {
          return null;
        }
        return {
          ...col,
          files: matchingFiles,
          subfolders: matchingSubs,
        };
      })
      .filter((col): col is BoardColumn => col !== null);
  }, [columns, normalizedQuery]);

  const handleToggleSubfolder = useCallback((id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleSaveLinkPref = useCallback(async (pref: LinkPreference) => {
    setLinkPref(pref);
    const res = await fetch("/api/user/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ linkPreference: pref }),
    });
    if (res.ok) {
      toast.success(`Saved link preference: ${pref}`);
    }
  }, []);

  const handleOpenFileName = useCallback(
    (file: BoardFileItem, e: React.MouseEvent) => {
      const target: LaunchTarget = {
        fileKey: file.file_key,
        name: file.name,
        editorType: file.editor_type,
      };

      // Ctrl / Cmd click ALWAYS opens in the browser directly
      if (e.ctrlKey || e.metaKey) {
        openFigmaBrowserLink(target);
        return;
      }

      if (linkPref === "browser") {
        openFigmaBrowserLink(target);
        return;
      }

      if (linkPref === "desktop") {
        triggerFigmaDesktopLink(target);
        setDesktopFallback(target);
        return;
      }

      // No saved choice: attempt `figma://` immediately AND open dialog with browser option
      triggerFigmaDesktopLink(target);
      setLaunchTarget(target);
    },
    [linkPref]
  );

  const handleOpenNotes = useCallback((file: BoardFileItem) => {
    setNotesTarget({
      type: "file",
      figmaId: file.file_key,
      name: file.name,
      editorType: file.editor_type,
      lastModified: file.last_modified,
      archivedAt: file.archived_at,
    });
  }, []);

  const handleOpenFolderNotes = useCallback(
    (folder: { figma_folder_id: string; name: string }) => {
      setNotesTarget({
        type: "folder",
        figmaId: folder.figma_folder_id,
        name: folder.name,
      });
    },
    []
  );

  const handleNoteCountChange = useCallback(
    (type: NoteTargetType, figmaId: string, count: number) => {
      function updateSub(node: BoardSubfolderNode): BoardSubfolderNode {
        return {
          ...node,
          note_count:
            type === "folder" && node.figma_folder_id === figmaId
              ? count
              : node.note_count,
          files:
            type === "file"
              ? node.files.map((f) =>
                  f.file_key === figmaId ? { ...f, note_count: count } : f
                )
              : node.files,
          subfolders: node.subfolders.map(updateSub),
        };
      }

      setColumns((prev) =>
        prev.map((col) => ({
          ...col,
          note_count:
            type === "folder" && col.figma_folder_id === figmaId
              ? count
              : col.note_count,
          files:
            type === "file"
              ? col.files.map((f) =>
                  f.file_key === figmaId ? { ...f, note_count: count } : f
                )
              : col.files,
          subfolders: col.subfolders.map(updateSub),
        }))
      );
    },
    []
  );

  async function handleRefreshSync() {
    setSyncing(true);
    try {
      const res = await fetch("/api/sync", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Sync failed to start.");
        return;
      }

      const run = data.run as SyncRunRow;
      setActiveRun(
        ["queued", "running", "waiting_rate_limit", "paused"].includes(run.status)
          ? run
          : null
      );

      // Refresh board data from DB
      const boardUrl = teamId
        ? `/api/board?teamId=${encodeURIComponent(teamId)}`
        : "/api/board";
      const boardRes = await fetch(boardUrl, { cache: "no-store" });
      if (boardRes.ok) {
        const boardData = (await boardRes.json()) as BoardData;
        setColumns(boardData.columns);
        setLastSyncedAt(boardData.last_successful_sync_at);
      }

      if (run.status === "completed") {
        toast.success("Board synced with Figma");
      } else if (run.status === "waiting_rate_limit") {
        toast.warning("Paused for Figma rate limit — progress saved.");
      } else if (run.status === "paused") {
        toast.info("Sync progress saved — click Resume to continue.");
      } else if (run.status === "completed_with_errors") {
        toast.warning("Sync completed with some warnings. Nothing was archived.");
      } else {
        toast.error("Sync failed. Existing items and notes were preserved.");
      }
    } catch {
      toast.error("Network error while syncing.");
    } finally {
      setSyncing(false);
    }
  }

  async function handleDragEnd(event: DragEndEvent) {
    if (!isAdmin) return;
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const activeId = String(active.id);
    const overId = String(over.id);

    // Reorder top-level columns
    if (activeId.startsWith("col:") && overId.startsWith("col:")) {
      const fromId = activeId.replace("col:", "");
      const toId = overId.replace("col:", "");
      const oldIndex = columns.findIndex((c) => c.id === fromId);
      const newIndex = columns.findIndex((c) => c.id === toId);
      if (oldIndex < 0 || newIndex < 0) return;

      const reordered = arrayMove(columns, oldIndex, newIndex).map((col, idx) => ({
        ...col,
        sort_order: idx,
      }));
      setColumns(reordered);

      const res = await fetch("/api/board/reorder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "columns",
          folderIds: reordered.map((c) => c.id),
        }),
      });
      if (!res.ok) {
        toast.error("Could not save column order.");
      }
      return;
    }

    // Reorder cards within the same folder
    if (activeId.startsWith("file:") && overId.startsWith("file:")) {
      const folderId = active.data.current?.folderId as string | undefined;
      const targetFolderId = over.data.current?.folderId as string | undefined;
      if (!folderId || folderId !== targetFolderId) return;

      const fromFileId = activeId.replace("file:", "");
      const toFileId = overId.replace("file:", "");

      let nextOrderIds: string[] | null = null;

      function reorderInFiles(files: BoardFileItem[]): BoardFileItem[] {
        const oldIdx = files.findIndex((f) => f.id === fromFileId);
        const newIdx = files.findIndex((f) => f.id === toFileId);
        if (oldIdx < 0 || newIdx < 0) return files;
        const moved = arrayMove(files, oldIdx, newIdx).map((f, i) => ({
          ...f,
          sort_order: i,
        }));
        nextOrderIds = moved.map((f) => f.id);
        return moved;
      }

      function reorderSub(node: BoardSubfolderNode): BoardSubfolderNode {
        return {
          ...node,
          files: node.id === folderId ? reorderInFiles(node.files) : node.files,
          subfolders: node.subfolders.map(reorderSub),
        };
      }

      setColumns((prev) =>
        prev.map((col) => ({
          ...col,
          files: col.id === folderId ? reorderInFiles(col.files) : col.files,
          subfolders: col.subfolders.map(reorderSub),
        }))
      );

      if (nextOrderIds) {
        const res = await fetch("/api/board/reorder", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            type: "cards",
            folderId,
            fileIds: nextOrderIds,
          }),
        });
        if (!res.ok) {
          toast.error("Could not save card order.");
        }
      }
    }
  }

  return (
    <div className="flex flex-1 flex-col">
      {/* Toolbar */}
      <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/55">
        <div className="mx-auto flex max-w-[1920px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-5">
          <div className="flex flex-1 flex-wrap items-center gap-2 min-w-[240px]">
            {teamId ? (
              <div className="flex items-center gap-2 pr-2 mr-1 border-r border-[var(--border-subtle)]">
                <Link
                  href="/"
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Teams
                </Link>
                <span className="text-xs font-semibold text-[var(--text-primary)] truncate max-w-[180px]">
                  {teamName ?? `Team ${teamId}`}
                </span>
              </div>
            ) : null}
            <div className="relative w-full max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-tertiary)]" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search files or folders…"
                className="h-8.5 pl-8 pr-8 text-xs"
                aria-label="Search files or folders"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] cursor-pointer"
                  aria-label="Clear search"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>

            <div className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 h-8.5">
              <ArrowUpDown className="h-3.5 w-3.5 text-[var(--text-tertiary)]" />
              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as SortMode)}
                aria-label="Sort files"
                className="bg-transparent text-xs font-medium text-[var(--text-primary)] focus:outline-none cursor-pointer"
              >
                <option value="order">Board order</option>
                <option value="name">Name (A–Z)</option>
                <option value="modified">Last modified</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)]"
              title={lastSyncedAt ?? "No completed sync yet"}
            >
              <Clock className="h-3.5 w-3.5 text-[var(--text-tertiary)]" />
              <span className="hidden sm:inline">Synced:</span>
              <strong className="font-medium text-[var(--text-primary)]">
                {formatRelativeDate(lastSyncedAt)}
              </strong>
            </span>

            {isAdmin ? (
              <Button
                variant="primary"
                size="sm"
                onClick={handleRefreshSync}
                disabled={syncing}
              >
                {syncing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                {activeRun ? "Resume sync" : "Refresh"}
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {/* Status banners */}
      <div className="mx-auto w-full max-w-[1920px] space-y-2 px-4 pt-3 sm:px-5 empty:pt-0">
        {isAdmin && initialData.expired_tokens_count > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--danger)]/35 bg-[var(--danger-soft)] px-3.5 py-2 text-xs text-[var(--danger)]">
            <span className="inline-flex items-center gap-2 font-medium">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {initialData.expired_tokens_count} Figma token(s) expired or rejected. Replace to keep syncing.
            </span>
            <Link href="/admin" className="font-semibold underline underline-offset-2">
              Manage tokens
            </Link>
          </div>
        ) : null}

        {isAdmin &&
        initialData.expired_tokens_count === 0 &&
        initialData.expiring_tokens_count > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--warning)]/35 bg-[var(--warning-soft)] px-3.5 py-2 text-xs text-[var(--warning)]">
            <span className="inline-flex items-center gap-2 font-medium">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {initialData.expiring_tokens_count} Figma token(s) expire within 14 days.
            </span>
            <Link href="/admin" className="font-semibold underline underline-offset-2">
              Replace token
            </Link>
          </div>
        ) : null}

        {activeRun ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-3.5 py-2 text-xs text-[var(--accent-text)]">
            <span className="inline-flex items-center gap-2 font-medium">
              {activeRun.status === "running" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
              ) : (
                <Clock className="h-3.5 w-3.5 shrink-0" />
              )}
              {activeRun.status === "waiting_rate_limit"
                ? `Rate-limited by Figma — retrying after ${
                    activeRun.next_retry_at
                      ? new Date(activeRun.next_retry_at).toLocaleTimeString("en-US")
                      : "cooldown"
                  }.`
                : `Sync in progress (${activeRun.completed_tasks}/${activeRun.total_tasks} tasks complete).`}
            </span>
            {isAdmin ? (
              <Button variant="secondary" size="sm" onClick={handleRefreshSync} disabled={syncing}>
                Continue now
              </Button>
            ) : null}
          </div>
        ) : null}

        {desktopFallback ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs shadow-2xs">
            <span className="text-[var(--text-secondary)]">
              Tried opening <strong className="text-[var(--text-primary)]">{desktopFallback.name}</strong> in Figma desktop. Didn’t launch?
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  openFigmaBrowserLink(desktopFallback);
                  setDesktopFallback(null);
                }}
              >
                Open in browser
              </Button>
              <button
                type="button"
                onClick={() => setDesktopFallback(null)}
                className="text-[var(--text-tertiary)] hover:text-[var(--text-primary)] cursor-pointer"
                aria-label="Dismiss fallback"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {/* Empty states or Horizontal Kanban Board */}
      {columns.length === 0 ? (
        <div className="mx-auto flex flex-1 max-w-md flex-col items-center justify-center px-6 py-20 text-center">
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <FolderOpen className="h-6 w-6" />
          </div>
          <h1 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
            {hasConnections ? "No folders selected yet" : "Board is empty"}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
            {isAdmin
              ? hasConnections
                ? "Choose which Figma team folders should appear as columns on this board."
                : "Add your Figma personal access token (folders:read) and paste your team links in bulk to get started."
              : "An admin hasn’t added any Figma folders to this board yet. Check back shortly."}
          </p>
          {isAdmin ? (
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <Button
                variant="primary"
                size="md"
                onClick={() => setOnboardingTokenOpen(true)}
              >
                <KeyRound className="h-4 w-4" />
                Add Figma token (bulk)
              </Button>
              <Link
                href="/admin"
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors"
              >
                <Shield className="h-4 w-4" />
                Admin setup
              </Link>
            </div>
          ) : null}
        </div>
      ) : filteredColumns.length === 0 ? (
        <div className="mx-auto flex flex-1 max-w-md flex-col items-center justify-center px-6 py-20 text-center">
          <Search className="h-8 w-8 text-[var(--text-tertiary)] opacity-60 mb-3" />
          <p className="text-sm font-medium text-[var(--text-primary)]">
            No matches for “{searchQuery}”
          </p>
          <Button variant="secondary" size="sm" className="mt-3" onClick={() => setSearchQuery("")}>
            Clear search
          </Button>
        </div>
      ) : (
        <main className="board-scroll flex flex-1 items-start gap-4 overflow-x-auto snap-x snap-mandatory px-4 py-4 sm:px-5">
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext
              items={filteredColumns.map((c) => `col:${c.id}`)}
              strategy={horizontalListSortingStrategy}
            >
              {filteredColumns.map((column) => (
                <SortableColumn
                  key={column.id}
                  column={column}
                  isAdmin={isAdmin && !normalizedQuery}
                  sortMode={sortMode}
                  collapsed={collapsed}
                  onToggleSubfolder={handleToggleSubfolder}
                  onOpenFileName={handleOpenFileName}
                  onOpenNotes={handleOpenNotes}
                  onOpenFolderNotes={handleOpenFolderNotes}
                />
              ))}
            </SortableContext>
          </DndContext>
        </main>
      )}

      {/* Zoom-style link opener dialog */}
      <FileLauncherDialog
        target={launchTarget}
        onClose={() => setLaunchTarget(null)}
        onSavePreference={handleSaveLinkPref}
      />

      {/* Notes side panel */}
      <NotesDrawer
        target={notesTarget}
        onClose={() => setNotesTarget(null)}
        currentUserId={currentUser.id}
        currentUserRole={currentUser.role}
        onNoteCountChange={handleNoteCountChange}
      />

      {/* Admin-only onboarding / bulk token connect modal */}
      {isAdmin ? (
        <ConnectTokenModal
          open={onboardingTokenOpen}
          onOpenChange={setOnboardingTokenOpen}
          title={
            hasConnections
              ? "Add Figma token & teams (bulk)"
              : "Welcome — connect your Figma token"
          }
          description="Admin only. Paste one Personal Access Token (folders:read) and all your Figma team URLs or IDs (one per line)."
          onConnected={async () => {
            setHasConnections(true);
            const boardUrl = teamId
              ? `/api/board?teamId=${encodeURIComponent(teamId)}`
              : "/api/board";
            const boardRes = await fetch(boardUrl, { cache: "no-store" });
            if (boardRes.ok) {
              const boardData = (await boardRes.json()) as BoardData;
              setColumns(boardData.columns);
              setHasConnections(boardData.has_connections);
              setLastSyncedAt(boardData.last_successful_sync_at);
            }
          }}
        />
      ) : null}
    </div>
  );
}
