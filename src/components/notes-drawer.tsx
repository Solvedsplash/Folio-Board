"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ExternalLink,
  Laptop,
  Loader2,
  MessageSquarePlus,
  Pencil,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Dialog, SheetContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  openFigmaBrowserLink,
  triggerFigmaDesktopLink,
} from "@/components/file-launcher-dialog";
import { formatDateTime } from "@/lib/utils";
import type { EditorType, NoteRow, NoteTargetType, UserRole } from "@/types/database";

export interface NotesTarget {
  type: NoteTargetType;
  figmaId: string;
  name: string;
  editorType?: EditorType;
  lastModified?: string | null;
  archivedAt?: string | null;
}

interface NotesDrawerProps {
  target: NotesTarget | null;
  onClose: () => void;
  currentUserId: string;
  currentUserRole: UserRole;
  onNoteCountChange: (type: NoteTargetType, figmaId: string, count: number) => void;
}

export function NotesDrawer({
  target,
  onClose,
  currentUserId,
  currentUserRole,
  onNoteCountChange,
}: NotesDrawerProps) {
  const [notes, setNotes] = useState<NoteRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Composer draft is preserved if saving fails!
  const [newBody, setNewBody] = useState("");
  const [creating, setCreating] = useState(false);

  // Edit state preserves draft on error or 409 conflict!
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBody, setEditBody] = useState("");
  const [editVersion, setEditVersion] = useState<number>(1);
  const [savingEdit, setSavingEdit] = useState(false);
  const [conflictNote, setConflictNote] = useState<{
    body: string;
    version: number;
    updated_at: string;
  } | null>(null);

  const [prevTargetKey, setPrevTargetKey] = useState<string | null>(null);
  const currentTargetKey = target ? `${target.type}:${target.figmaId}` : null;

  if (currentTargetKey !== prevTargetKey) {
    setPrevTargetKey(currentTargetKey);
    setEditingId(null);
    setConflictNote(null);
    setError(null);
    setNotes([]);
  }

  useEffect(() => {
    if (!target) return;
    let cancelled = false;

    async function fetchNotes() {
      if (!target) return;
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams({
          targetType: target.type,
          targetFigmaId: target.figmaId,
        });
        const res = await fetch(`/api/notes?${qs.toString()}`, {
          cache: "no-store",
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error ?? "Could not load notes.");
        }
        if (cancelled) return;
        const fetched = (data.notes ?? []) as NoteRow[];
        setNotes(fetched);
        onNoteCountChange(target.type, target.figmaId, fetched.length);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load notes.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void fetchNotes();
    return () => {
      cancelled = true;
    };
  }, [target, onNoteCountChange]);

  async function handleCreateNote(e: React.FormEvent) {
    e.preventDefault();
    if (!target || !newBody.trim()) return;

    setCreating(true);
    try {
      const res = await fetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetType: target.type,
          targetFigmaId: target.figmaId,
          body: newBody.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Could not save note. Your draft was kept.");
        return;
      }
      const next = [data.note as NoteRow, ...notes];
      setNotes(next);
      setNewBody("");
      onNoteCountChange(target.type, target.figmaId, next.length);
      toast.success("Note saved");
    } catch {
      toast.error("Network error. Your draft was kept — try saving again.");
    } finally {
      setCreating(false);
    }
  }

  function startEdit(note: NoteRow) {
    setEditingId(note.id);
    setEditBody(note.body);
    setEditVersion(note.version);
    setConflictNote(null);
  }

  async function handleSaveEdit(noteId: string) {
    if (!editBody.trim()) {
      toast.error("Note cannot be empty.");
      return;
    }

    setSavingEdit(true);
    setConflictNote(null);
    try {
      const res = await fetch(`/api/notes/${noteId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          body: editBody.trim(),
          version: editVersion,
        }),
      });
      const data = await res.json();

      if (res.status === 409) {
        setConflictNote(data.latest ?? null);
        if (data.latest?.version) {
          setEditVersion(data.latest.version);
        }
        toast.warning(
          data.error ?? "This note changed since you opened it. Your draft is safe."
        );
        return;
      }

      if (!res.ok) {
        toast.error(data.error ?? "Could not update note. Your draft was kept.");
        return;
      }

      const updated = data.note as NoteRow;
      setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
      setEditingId(null);
      setConflictNote(null);
      toast.success("Note updated");
    } catch {
      toast.error("Network error. Your draft was kept.");
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleDelete(noteId: string) {
    if (!target) return;
    try {
      const res = await fetch(`/api/notes/${noteId}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Could not delete note.");
        return;
      }
      const next = notes.filter((n) => n.id !== noteId);
      setNotes(next);
      onNoteCountChange(target.type, target.figmaId, next.length);
      toast.success("Note deleted");
    } catch {
      toast.error("Network error deleting note.");
    }
  }

  return (
    <Dialog open={Boolean(target)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        title={target?.name ?? "Notes"}
        subtitle={
          target
            ? `${target.type === "file" ? "File key" : "Folder ID"}: ${target.figmaId}`
            : undefined
        }
      >
        {target ? (
          <div className="p-5 space-y-5">
            {target.archivedAt ? (
              <div className="flex items-center gap-2 rounded-xl border border-[var(--warning)]/30 bg-[var(--warning-soft)] px-3 py-2 text-xs text-[var(--warning)]">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                Archived on {formatDateTime(target.archivedAt)}. Notes remain preserved here.
              </div>
            ) : null}

            {/* Quick open buttons for files */}
            {target.type === "file" ? (
              <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/60 p-3">
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() =>
                      triggerFigmaDesktopLink({
                        fileKey: target.figmaId,
                        name: target.name,
                        editorType: target.editorType ?? "design",
                      })
                    }
                  >
                    <Laptop className="h-3.5 w-3.5" />
                    Open desktop app
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      openFigmaBrowserLink({
                        fileKey: target.figmaId,
                        name: target.name,
                        editorType: target.editorType ?? "design",
                      })
                    }
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Open in browser
                  </Button>
                </div>
                <p className="text-[11px] text-[var(--text-secondary)]">
                  Opening a file still requires Figma permission. Notes stay inside FolioBoard
                  and are never sent to Figma.
                </p>
              </div>
            ) : (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/60 px-3 py-2 text-[11px] text-[var(--text-secondary)]">
                Nested Figma folders do not have a guaranteed universal deep link via the v2 API.
                Notes stay inside FolioBoard and are never sent to Figma.
              </div>
            )}

            {/* Add note form */}
            <form onSubmit={handleCreateNote} className="space-y-2">
              <label
                htmlFor="new-note-input"
                className="block text-xs font-semibold text-[var(--text-primary)]"
              >
                Add a note
              </label>
              <Textarea
                id="new-note-input"
                rows={3}
                value={newBody}
                onChange={(e) => setNewBody(e.target.value)}
                placeholder="Context, review status, owner, or handoff details…"
                maxLength={10000}
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[var(--text-tertiary)]">
                  Tied to {target.type === "file" ? "file key" : "folder ID"} — survives renames & moves
                </span>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={creating || !newBody.trim()}
                >
                  {creating ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <MessageSquarePlus className="h-3.5 w-3.5" />
                  )}
                  Save note
                </Button>
              </div>
            </form>

            {/* Notes list */}
            <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
                  Notes ({notes.length})
                </h3>
                {loading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--text-tertiary)]" />
                ) : null}
              </div>

              {error ? (
                <div className="rounded-xl border border-[var(--danger)]/30 bg-[var(--danger-soft)] p-3 text-xs text-[var(--danger)]">
                  {error}
                </div>
              ) : null}

              {!loading && notes.length === 0 ? (
                <p className="rounded-xl border border-dashed border-[var(--border-subtle)] py-8 text-center text-xs text-[var(--text-tertiary)]">
                  No notes yet. Add context above for your team.
                </p>
              ) : null}

              {notes.map((note) => {
                const isAuthor = note.author_id === currentUserId;
                const canDelete = isAuthor || currentUserRole === "admin";
                const isEditing = editingId === note.id;
                const authorLabel =
                  note.author?.display_name || note.author?.email || "Team member";

                return (
                  <article
                    key={note.id}
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-hover)] p-3.5 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                            {authorLabel}
                          </span>
                          {note.author?.status === "removed" ? (
                            <Badge variant="neutral">Removed</Badge>
                          ) : null}
                        </div>
                        <p className="text-[11px] text-[var(--text-tertiary)]">
                          {formatDateTime(note.updated_at)}
                          {note.version > 1 ? ` · edited (v${note.version})` : ""}
                        </p>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {isAuthor && !isEditing ? (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            aria-label="Edit note"
                            onClick={() => startEdit(note)}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                        ) : null}
                        {canDelete ? (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                            aria-label="Delete note"
                            onClick={() => handleDelete(note.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        ) : null}
                      </div>
                    </div>

                    {isEditing ? (
                      <div className="space-y-2 pt-1">
                        {conflictNote ? (
                          <div className="rounded-lg border border-[var(--warning)]/40 bg-[var(--warning-soft)] p-2.5 text-[11px] space-y-1">
                            <p className="font-semibold text-[var(--warning)]">
                              Conflict detected — latest saved version (v{conflictNote.version}):
                            </p>
                            <p className="whitespace-pre-wrap text-[var(--text-primary)]">
                              {conflictNote.body}
                            </p>
                            <p className="text-[var(--text-secondary)]">
                              Your draft below was kept. Review and click Save again to overwrite with v{conflictNote.version + 1}.
                            </p>
                          </div>
                        ) : null}
                        <Textarea
                          rows={4}
                          value={editBody}
                          onChange={(e) => setEditBody(e.target.value)}
                          maxLength={10000}
                        />
                        <div className="flex items-center justify-end gap-2">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setEditingId(null);
                              setConflictNote(null);
                            }}
                          >
                            Cancel
                          </Button>
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={savingEdit || !editBody.trim()}
                            onClick={() => handleSaveEdit(note.id)}
                          >
                            {savingEdit ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : null}
                            Save changes
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-[var(--text-primary)]">
                        {note.body}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          </div>
        ) : null}
      </SheetContent>
    </Dialog>
  );
}
