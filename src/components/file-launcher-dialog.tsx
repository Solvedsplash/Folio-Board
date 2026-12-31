"use client";

import { useState } from "react";
import { ExternalLink, Info, Laptop } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { buildFigmaDesktopUrl, buildFigmaWebUrl } from "@/lib/figma-urls";
import type { EditorType, LinkPreference } from "@/types/database";

export interface LaunchTarget {
  fileKey: string;
  name: string;
  editorType: EditorType;
}

interface FileLauncherDialogProps {
  target: LaunchTarget | null;
  onClose: () => void;
  onSavePreference: (pref: LinkPreference) => Promise<void>;
}

/**
 * Triggers the OS `figma://` handler via a synthetic anchor click so browsers
 * show their native "Open Figma?" confirmation prompt cleanly.
 */
export function triggerFigmaDesktopLink(target: LaunchTarget) {
  const url = buildFigmaDesktopUrl(target.fileKey, target.name, target.editorType);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}

export function openFigmaBrowserLink(target: LaunchTarget) {
  const url = buildFigmaWebUrl(target.fileKey, target.name, target.editorType);
  window.open(url, "_blank", "noopener,noreferrer");
}

export function FileLauncherDialog({
  target,
  onClose,
  onSavePreference,
}: FileLauncherDialogProps) {
  const [remember, setRemember] = useState(false);
  const [saving, setSaving] = useState(false);

  async function handleChoose(choice: "desktop" | "browser") {
    if (!target) return;

    if (remember) {
      setSaving(true);
      try {
        await onSavePreference(choice);
      } finally {
        setSaving(false);
      }
    }

    if (choice === "desktop") {
      triggerFigmaDesktopLink(target);
    } else {
      openFigmaBrowserLink(target);
    }
    setRemember(false);
    onClose();
  }

  return (
    <Dialog open={Boolean(target)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title={target ? `Open “${target.name}”` : "Open Figma file"}
        description="Your browser cannot tell whether the Figma desktop app is installed, so both options are always available. You can change your saved choice anytime in Settings."
      >
        <div className="space-y-3 mt-2">
          <div className="grid gap-2">
            <Button
              variant="primary"
              size="lg"
              disabled={saving}
              onClick={() => handleChoose("desktop")}
              className="w-full justify-start"
            >
              <Laptop className="h-4 w-4" />
              Open Figma desktop
            </Button>
            <Button
              variant="secondary"
              size="lg"
              disabled={saving}
              onClick={() => handleChoose("browser")}
              className="w-full justify-start"
            >
              <ExternalLink className="h-4 w-4" />
              Continue in browser
            </Button>
          </div>

          <label className="flex items-center gap-2 rounded-lg bg-[var(--bg-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-[var(--accent)]"
            />
            Remember my choice
          </label>

          <div className="flex items-start gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-hover)] p-2.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
            <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[var(--accent)]" />
            <p>
              This link does not grant Figma access. If Figma asks for permission, click{" "}
              <strong className="text-[var(--text-primary)]">Request access</strong> in
              Figma or ask a team admin to invite your Figma account. Tip: hold{" "}
              <kbd className="rounded border border-[var(--border-strong)] px-1 py-0.2 text-[10px]">
                Ctrl
              </kbd>
              /
              <kbd className="rounded border border-[var(--border-strong)] px-1 py-0.2 text-[10px]">
                Cmd
              </kbd>{" "}
              when clicking a file name to always open in the browser.
            </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
