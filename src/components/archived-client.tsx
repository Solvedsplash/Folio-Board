"use client";

import { useState } from "react";
import { Archive, FileText, FolderOpen, MessageSquareText } from "lucide-react";
import { NotesDrawer, type NotesTarget } from "@/components/notes-drawer";
import { Badge } from "@/components/ui/badge";
import { formatShortDate } from "@/lib/utils";
import type { AppUser, FileRow, FolderRow, NoteTargetType } from "@/types/database";

interface ArchivedFolder extends FolderRow {
  note_count: number;
}
interface ArchivedFile extends FileRow {
  note_count: number;
}

export function ArchivedClient({
  initialFolders,
  initialFiles,
  currentUser,
}: {
  initialFolders: ArchivedFolder[];
  initialFiles: ArchivedFile[];
  currentUser: AppUser;
}) {
  const [folders, setFolders] = useState(initialFolders);
  const [files, setFiles] = useState(initialFiles);
  const [notesTarget, setNotesTarget] = useState<NotesTarget | null>(null);

  function handleCountChange(type: NoteTargetType, figmaId: string, count: number) {
    if (type === "folder") {
      setFolders((prev) =>
        prev.map((f) =>
          f.figma_folder_id === figmaId ? { ...f, note_count: count } : f
        )
      );
    } else {
      setFiles((prev) =>
        prev.map((f) => (f.file_key === figmaId ? { ...f, note_count: count } : f))
      );
    }
  }

  const isEmpty = folders.length === 0 && files.length === 0;

  return (
    <main className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6 space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
          Archived items
        </h1>
        <p className="text-sm text-[var(--text-secondary)]">
          Items are archived only after a complete, error-free sync confirms they disappeared
          from Figma. All notes remain preserved here.
        </p>
      </div>

      {isEmpty ? (
        <div className="rounded-2xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] py-16 text-center space-y-2">
          <Archive className="mx-auto h-7 w-7 text-[var(--text-tertiary)] opacity-60" />
          <p className="text-sm font-medium text-[var(--text-primary)]">
            Nothing archived
          </p>
          <p className="text-xs text-[var(--text-tertiary)]">
            Removed Figma files and folders will appear here with their notes intact.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {folders.length > 0 ? (
            <section className="space-y-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
                Folders ({folders.length})
              </h2>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {folders.map((folder) => (
                  <button
                    key={folder.id}
                    type="button"
                    onClick={() =>
                      setNotesTarget({
                        type: "folder",
                        figmaId: folder.figma_folder_id,
                        name: folder.name,
                        archivedAt: folder.archived_at,
                      })
                    }
                    className="flex items-start justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 text-left hover:border-[var(--accent)]/50 transition-colors cursor-pointer"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <FolderOpen className="h-4 w-4 shrink-0 text-[var(--text-tertiary)]" />
                        <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                          {folder.name}
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--text-tertiary)] font-mono truncate">
                        ID: {folder.figma_folder_id} · Archived {formatShortDate(folder.archived_at)}
                      </p>
                    </div>
                    <Badge variant={folder.note_count > 0 ? "accent" : "neutral"}>
                      <MessageSquareText className="h-3 w-3" />
                      {folder.note_count}
                    </Badge>
                  </button>
                ))}
              </div>
            </section>
          ) : null}

          {files.length > 0 ? (
            <section className="space-y-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
                Files ({files.length})
              </h2>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {files.map((file) => (
                  <button
                    key={file.id}
                    type="button"
                    onClick={() =>
                      setNotesTarget({
                        type: "file",
                        figmaId: file.file_key,
                        name: file.name,
                        editorType: file.editor_type,
                        lastModified: file.last_modified,
                        archivedAt: file.archived_at,
                      })
                    }
                    className="flex items-start justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 text-left hover:border-[var(--accent)]/50 transition-colors cursor-pointer"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <FileText className="h-4 w-4 shrink-0 text-[var(--text-tertiary)]" />
                        <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                          {file.name}
                        </span>
                      </div>
                      <p className="text-[11px] text-[var(--text-tertiary)] font-mono truncate">
                        Key: {file.file_key} · Archived {formatShortDate(file.archived_at)}
                      </p>
                    </div>
                    <Badge variant={file.note_count > 0 ? "accent" : "neutral"}>
                      <MessageSquareText className="h-3 w-3" />
                      {file.note_count}
                    </Badge>
                  </button>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      )}

      <NotesDrawer
        target={notesTarget}
        onClose={() => setNotesTarget(null)}
        currentUserId={currentUser.id}
        currentUserRole={currentUser.role}
        onNoteCountChange={handleCountChange}
      />
    </main>
  );
}
