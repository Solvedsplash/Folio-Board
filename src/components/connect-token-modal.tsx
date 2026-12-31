"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Layers,
  Loader2,
  Shield,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { parseBulkTeamEntries } from "@/lib/figma-urls";

interface BulkTeamResult {
  teamId: string;
  label: string;
  status: "connected" | "rate_limited" | "failed" | "skipped";
  foldersCount?: number;
  statusCode?: number;
  error?: string;
}

interface ConnectTokenModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  description?: string;
  onConnected?: () => void | Promise<void>;
}

function defaultExpiryDate(): string {
  const d = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

export function ConnectTokenModal({
  open,
  onOpenChange,
  title = "Add Figma token & teams (bulk)",
  description = "Admin only. Paste one Personal Access Token (folders:read) and any number of Figma team URLs or IDs — one per line.",
  onConnected,
}: ConnectTokenModalProps) {
  const [token, setToken] = useState("");
  const [expiresAt, setExpiresAt] = useState(defaultExpiryDate);
  const [teamsInput, setTeamsInput] = useState("");
  const [autoSelectAll, setAutoSelectAll] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [results, setResults] = useState<BulkTeamResult[] | null>(null);
  const [summary, setSummary] = useState<{
    connectedCount: number;
    failedCount: number;
    totalFoldersDiscovered: number;
  } | null>(null);

  const preview = useMemo(() => parseBulkTeamEntries(teamsInput), [teamsInput]);

  function resetForm() {
    setToken("");
    setTeamsInput("");
    setResults(null);
    setSummary(null);
    setAutoSelectAll(false);
    setExpiresAt(defaultExpiryDate());
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (preview.valid.length === 0) {
      toast.error("Paste at least one valid Figma team URL or numeric team ID.");
      return;
    }

    setSubmitting(true);
    setResults(null);
    setSummary(null);

    try {
      const res = await fetch("/api/admin/connections/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: token.trim(),
          expiresAt,
          teamsInput,
          autoSelectAllFolders: autoSelectAll,
        }),
      });
      const data = await res.json();

      if (Array.isArray(data.results)) {
        setResults(data.results as BulkTeamResult[]);
        setSummary({
          connectedCount: data.connectedCount ?? 0,
          failedCount: data.failedCount ?? 0,
          totalFoldersDiscovered: data.totalFoldersDiscovered ?? 0,
        });
      }

      if (!res.ok) {
        toast.error(data.error ?? "Could not connect Figma teams.");
        return;
      }

      toast.success(
        `Connected ${data.connectedCount} team(s) and discovered ${data.totalFoldersDiscovered} folder(s).`
      );
      setToken("");
      await onConnected?.();
    } catch {
      toast.error("Network error connecting Figma token.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          setResults(null);
          setSummary(null);
        }
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent
        title={title}
        description={description}
        className="max-w-xl max-h-[90vh] overflow-y-auto board-scroll"
      >
        <div className="space-y-4 mt-1">
          <div className="flex items-center gap-2 rounded-lg bg-[var(--accent-soft)]/70 px-3 py-2 text-[11px] text-[var(--accent-text)]">
            <Shield className="h-3.5 w-3.5 shrink-0" />
            <span>
              Encrypted server-side with AES-256-GCM. Viewers never see this button, your token, or unselected folders.
            </span>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
              <div>
                <Label htmlFor="bulk-token">Figma personal access token</Label>
                <Input
                  id="bulk-token"
                  type="password"
                  required
                  autoComplete="off"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="figd_…"
                />
              </div>
              <div>
                <Label htmlFor="bulk-expiry">Expiry date (max 90d)</Label>
                <Input
                  id="bulk-expiry"
                  type="date"
                  required
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <Label htmlFor="bulk-teams" className="mb-0">
                  Team URLs or numeric Team IDs (one per line)
                </Label>
                {teamsInput.trim() ? (
                  <div className="flex items-center gap-1.5">
                    <Badge variant={preview.valid.length > 0 ? "success" : "danger"}>
                      {preview.valid.length} valid
                    </Badge>
                    {preview.duplicatesRemoved > 0 ? (
                      <Badge variant="neutral">
                        {preview.duplicatesRemoved} duplicate(s) skipped
                      </Badge>
                    ) : null}
                    {preview.invalid.length > 0 ? (
                      <Badge variant="warning">{preview.invalid.length} invalid</Badge>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <Textarea
                id="bulk-teams"
                rows={6}
                required
                value={teamsInput}
                onChange={(e) => setTeamsInput(e.target.value)}
                className="font-mono text-xs"
                placeholder={
                  "https://www.figma.com/files/team/123456789/Dialaxy-Website-V3.1\nhttps://www.figma.com/files/team/987654321/Ozone-Design-System\n112233445566"
                }
              />
              <p className="mt-1 text-[11px] text-[var(--text-tertiary)]">
                Tip: In Figma, right-click any team name → <strong>Copy link</strong>. Paste all team links at once (newlines or commas). Figma’s API has no endpoint to auto-list teams.
              </p>
            </div>

            <label className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/60 px-3 py-2 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoSelectAll}
                onChange={(e) => setAutoSelectAll(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-[var(--accent)]"
              />
              Automatically show all newly discovered folders on the board
            </label>

            {preview.invalid.length > 0 ? (
              <div className="rounded-lg border border-[var(--warning)]/35 bg-[var(--warning-soft)] p-2.5 text-[11px] text-[var(--warning)] space-y-1">
                <p className="font-semibold">
                  Could not find a numeric Team ID in {preview.invalid.length} line(s):
                </p>
                <p className="font-mono break-all">
                  {preview.invalid.slice(0, 5).join(", ")}
                  {preview.invalid.length > 5 ? "…" : ""}
                </p>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={resetForm}
                disabled={submitting}
              >
                Clear
              </Button>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => onOpenChange(false)}
                >
                  Close
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={submitting || preview.valid.length === 0 || !token.trim()}
                >
                  {submitting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <KeyRound className="h-3.5 w-3.5" />
                  )}
                  Verify & connect {preview.valid.length || ""} team
                  {preview.valid.length === 1 ? "" : "s"}
                </Button>
              </div>
            </div>
          </form>

          {results && summary ? (
            <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-tertiary)]">
                  Results ({summary.connectedCount} connected, {summary.failedCount} failed)
                </h3>
                {summary.connectedCount > 0 ? (
                  <Link
                    href="/admin"
                    onClick={() => onOpenChange(false)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent)] hover:underline"
                  >
                    <Layers className="h-3.5 w-3.5" />
                    Pick folders in Admin →
                  </Link>
                ) : null}
              </div>
              <ul className="max-h-52 overflow-y-auto board-scroll divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-hover)]">
                {results.map((r) => (
                  <li
                    key={r.teamId}
                    className="flex items-start justify-between gap-3 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-[var(--text-primary)] truncate">
                        {r.label}
                      </p>
                      <p className="font-mono text-[11px] text-[var(--text-tertiary)]">
                        ID: {r.teamId}
                        {r.status === "connected"
                          ? ` · ${r.foldersCount ?? 0} folder(s)`
                          : ""}
                      </p>
                      {r.error ? (
                        <p className="mt-0.5 text-[11px] text-[var(--danger)]">
                          {r.error}
                        </p>
                      ) : null}
                    </div>
                    <Badge
                      variant={
                        r.status === "connected"
                          ? "success"
                          : r.status === "rate_limited"
                            ? "warning"
                            : "danger"
                      }
                      className="shrink-0"
                    >
                      {r.status === "connected" ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : r.status === "rate_limited" ? (
                        <AlertTriangle className="h-3 w-3" />
                      ) : (
                        <XCircle className="h-3 w-3" />
                      )}
                      {r.status.replace("_", " ")}
                    </Badge>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
