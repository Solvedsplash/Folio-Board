"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  FileText,
  FolderKanban,
  KeyRound,
  Loader2,
  MessageSquareText,
  RefreshCw,
  Search,
  Shield,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConnectTokenModal } from "@/components/connect-token-modal";
import { formatRelativeDate } from "@/lib/utils";
import type { TeamsOverviewData } from "@/lib/board-data";
import type { AppUser } from "@/types/database";

interface TeamsOverviewClientProps {
  initialData: TeamsOverviewData;
  currentUser: AppUser;
}

export function TeamsOverviewClient({
  initialData,
  currentUser,
}: TeamsOverviewClientProps) {
  const router = useRouter();
  const isAdmin = currentUser.role === "admin";
  const [search, setSearch] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [tokenModalOpen, setTokenModalOpen] = useState(
    () => isAdmin && !initialData.has_connections
  );

  const query = search.trim().toLowerCase();
  const filteredTeams = useMemo(() => {
    if (!query) return initialData.teams;
    return initialData.teams.filter(
      (t) =>
        t.team_name.toLowerCase().includes(query) ||
        t.team_id.toLowerCase().includes(query)
    );
  }, [initialData.teams, query]);

  async function handleRefreshAll() {
    setSyncing(true);
    try {
      const res = await fetch("/api/sync", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Could not start sync.");
        return;
      }
      toast.success(`Sync status: ${data.run?.status ?? "updated"}`);
      router.refresh();
    } catch {
      toast.error("Network error starting sync.");
    } finally {
      setSyncing(false);
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-7 sm:px-6 space-y-6">
      {/* Top header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
            Figma Teams
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Select a team card to open its folders, files, and notes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)] mr-1">
            <Clock className="h-3.5 w-3.5 text-[var(--text-tertiary)]" />
            Synced:{" "}
            <strong className="font-medium text-[var(--text-primary)]">
              {formatRelativeDate(initialData.last_successful_sync_at)}
            </strong>
          </span>

          {isAdmin ? (
            <>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setTokenModalOpen(true)}
              >
                <KeyRound className="h-3.5 w-3.5" />
                Add Figma token
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={handleRefreshAll}
                disabled={syncing || !initialData.has_connections}
              >
                {syncing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                Refresh all
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {/* Search teams */}
      {initialData.teams.length > 0 ? (
        <div className="relative max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-tertiary)]" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter teams by name or ID…"
            className="pl-9 pr-9"
            aria-label="Filter teams"
          />
          {search ? (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] cursor-pointer"
              aria-label="Clear search"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Empty state or Team Cards grid */}
      {initialData.teams.length === 0 ? (
        <div className="mx-auto flex max-w-md flex-1 flex-col items-center justify-center py-16 text-center">
          <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <FolderKanban className="h-6 w-6" />
          </div>
          <h2 className="text-lg font-semibold text-[var(--text-primary)]">
            No Figma teams connected yet
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
            {isAdmin
              ? "Add your Figma personal access token (folders:read) and paste your team links in bulk to create a card for each team."
              : "An admin hasn’t connected any Figma teams yet. Check back shortly."}
          </p>
          {isAdmin ? (
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <Button
                variant="primary"
                size="md"
                onClick={() => setTokenModalOpen(true)}
              >
                <KeyRound className="h-4 w-4" />
                Add Figma token (bulk)
              </Button>
              <Link
                href="/admin"
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] transition-colors"
              >
                <Shield className="h-4 w-4" />
                Admin console
              </Link>
            </div>
          ) : null}
        </div>
      ) : filteredTeams.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] py-14 text-center space-y-2">
          <p className="text-sm font-medium text-[var(--text-primary)]">
            No teams match “{search}”
          </p>
          <Button variant="secondary" size="sm" onClick={() => setSearch("")}>
            Clear filter
          </Button>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredTeams.map((team) => {
            const initials = team.team_name
              .split(/\s+/)
              .slice(0, 2)
              .map((w) => w[0]?.toUpperCase() ?? "")
              .join("") || "F";

            return (
              <Link
                key={team.team_id}
                href={`/teams/${encodeURIComponent(team.team_id)}`}
                className="group flex flex-col justify-between rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-[var(--shadow-card)] transition-all hover:border-[var(--accent)]/50 hover:shadow-[var(--shadow-card-hover)]"
              >
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-sm font-bold text-[var(--accent-text)]">
                        {initials}
                      </div>
                      <div className="min-w-0">
                        <h2 className="truncate text-base font-semibold tracking-tight text-[var(--text-primary)] group-hover:text-[var(--accent)] transition-colors">
                          {team.team_name}
                        </h2>
                        <p className="font-mono text-[11px] text-[var(--text-tertiary)] truncate">
                          Team ID: {team.team_id}
                        </p>
                      </div>
                    </div>

                    <ArrowRight className="h-4 w-4 shrink-0 text-[var(--text-tertiary)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--accent)]" />
                  </div>

                  {/* Stats */}
                  <div className="grid grid-cols-3 gap-2 rounded-xl bg-[var(--bg-subtle)]/75 p-2.5 text-center">
                    <div>
                      <div className="flex items-center justify-center gap-1 text-sm font-semibold text-[var(--text-primary)]">
                        <FolderKanban className="h-3.5 w-3.5 text-[var(--accent)]" />
                        {team.visible_folder_count}
                      </div>
                      <p className="text-[10px] text-[var(--text-tertiary)]">
                        Shown folder{team.visible_folder_count === 1 ? "" : "s"}
                      </p>
                    </div>
                    <div>
                      <div className="flex items-center justify-center gap-1 text-sm font-semibold text-[var(--text-primary)]">
                        <FileText className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                        {team.file_count}
                      </div>
                      <p className="text-[10px] text-[var(--text-tertiary)]">Files</p>
                    </div>
                    <div>
                      <div className="flex items-center justify-center gap-1 text-sm font-semibold text-[var(--text-primary)]">
                        <MessageSquareText className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                        {team.note_count}
                      </div>
                      <p className="text-[10px] text-[var(--text-tertiary)]">Notes</p>
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between gap-2 border-t border-[var(--border-subtle)]/70 pt-3 text-[11px]">
                  <span className="text-[var(--text-tertiary)]">
                    Synced {formatRelativeDate(team.last_synced_at)}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {isAdmin && team.has_expired_token ? (
                      <Badge variant="danger">
                        <AlertTriangle className="h-3 w-3" />
                        Token expired
                      </Badge>
                    ) : isAdmin && team.has_expiring_token ? (
                      <Badge variant="warning">Expiring soon</Badge>
                    ) : team.visible_folder_count === 0 && team.total_folder_count > 0 ? (
                      <Badge variant="neutral">
                        {team.total_folder_count} hidden
                      </Badge>
                    ) : null}
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}

      {isAdmin ? (
        <ConnectTokenModal
          open={tokenModalOpen}
          onOpenChange={setTokenModalOpen}
          title={
            initialData.has_connections
              ? "Add Figma token & teams (bulk)"
              : "Welcome — connect your Figma token"
          }
          onConnected={() => {
            router.refresh();
          }}
        />
      ) : null}
    </main>
  );
}
