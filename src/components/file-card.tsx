"use client";

import { useState } from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { FileImage, GripVertical, MessageSquareText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn, formatRelativeDate } from "@/lib/utils";
import type { BoardFileItem } from "@/types/database";

interface FileCardProps {
  file: BoardFileItem;
  isAdmin: boolean;
  onOpenFileName: (file: BoardFileItem, e: React.MouseEvent) => void;
  onOpenNotes: (file: BoardFileItem) => void;
}

const editorBadgeLabel: Record<string, string> = {
  design: "Design",
  figjam: "FigJam",
  slides: "Slides",
  unknown: "File",
};

export function FileCard({
  file,
  isAdmin,
  onOpenFileName,
  onOpenNotes,
}: FileCardProps) {
  const [thumbFailed, setThumbFailed] = useState(false);

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: `file:${file.id}`,
    disabled: !isAdmin,
    data: {
      type: "file",
      folderId: file.folder_id,
      fileId: file.id,
    },
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const hasThumb = Boolean(file.thumbnail_url || file.thumbnail_storage_path) && !thumbFailed;

  return (
    <div
      ref={setNodeRef}
      style={style}
      onClick={() => onOpenNotes(file)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpenNotes(file);
        }
      }}
      role="button"
      tabIndex={0}
      aria-label={`Open notes for ${file.name}`}
      className={cn(
        "group relative rounded-xl bg-[var(--bg-surface)] overflow-hidden transition-all cursor-pointer select-none",
        "shadow-[var(--shadow-card)] hover:shadow-[var(--shadow-card-hover)]",
        isDragging && "z-20 opacity-90 ring-2 ring-[var(--accent)] rotate-[1deg]"
      )}
    >
      {/* Thumbnail area */}
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-[var(--bg-subtle)] border-b border-[var(--border-subtle)]/70">
        {hasThumb ? (
          <img
            src={`/api/thumbnails/${encodeURIComponent(file.file_key)}`}
            alt={file.name}
            loading="lazy"
            onError={() => setThumbFailed(true)}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-[var(--text-tertiary)]">
            <FileImage className="h-6 w-6 opacity-60" />
            <span className="text-[10px] font-medium uppercase tracking-wider">
              No preview
            </span>
          </div>
        )}

        <div className="absolute left-2 top-2">
          <Badge variant="neutral" className="bg-[var(--bg-surface)]/90 backdrop-blur-xs shadow-2xs">
            {editorBadgeLabel[file.editor_type] ?? "File"}
          </Badge>
        </div>

        {isAdmin ? (
          <button
            type="button"
            onClick={(e) => e.stopPropagation()}
            {...attributes}
            {...listeners}
            aria-label={`Drag to reorder ${file.name}`}
            className="absolute right-1.5 top-1.5 inline-flex h-7 w-7 items-center justify-center rounded-md bg-[var(--bg-surface)]/85 text-[var(--text-tertiary)] opacity-0 backdrop-blur-xs transition-opacity hover:text-[var(--text-primary)] group-hover:opacity-100 focus:opacity-100 cursor-grab active:cursor-grabbing"
          >
            <GripVertical className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>

      {/* Card body */}
      <div className="p-3 space-y-2">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpenFileName(file, e);
          }}
          className="text-left text-[13.5px] font-semibold leading-snug text-[var(--text-primary)] hover:text-[var(--accent)] hover:underline underline-offset-2 line-clamp-2 cursor-pointer"
          title="Click to open in Figma (Ctrl/Cmd-click for browser)"
        >
          {file.name}
        </button>

        <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-tertiary)]">
          <span title={file.last_modified ?? undefined}>
            Modified {formatRelativeDate(file.last_modified)}
          </span>
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 font-medium",
              file.note_count > 0
                ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                : "text-[var(--text-tertiary)]"
            )}
          >
            <MessageSquareText className="h-3 w-3" />
            {file.note_count}
          </span>
        </div>
      </div>
    </div>
  );
}
