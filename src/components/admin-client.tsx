"use client";

import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FolderKanban,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Label } from "@/components/ui/input";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { ConnectTokenModal } from "@/components/connect-token-modal";
import {
  cn,
  daysUntilDate,
  formatDateTime,
  formatShortDate,
  getTokenExpiryState,
} from "@/lib/utils";
import type {
  AppUser,
  FolderRow,
  SafeFigmaConnection,
  SyncRunRow,
} from "@/types/database";

interface AdminFolder extends FolderRow {
  admin_tokens_with_access: number;
}

interface AdminClientProps {
  currentUser: AppUser;
  initialConnections: SafeFigmaConnection[];
  initialFolders: AdminFolder[];
  initialUsers: AppUser[];
  initialSyncRuns: SyncRunRow[];
}

type AdminTab = "connections" | "folders" | "users" | "sync";

function defaultExpiryDate(): string {
  const d = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

export function AdminClient({
  currentUser,
  initialConnections,
  initialFolders,
  initialUsers,
  initialSyncRuns,
}: AdminClientProps) {
  const [tab, setTab] = useState<AdminTab>("connections");

  const [connections, setConnections] = useState(initialConnections);
  const [folders, setFolders] = useState(initialFolders);
  const [users, setUsers] = useState(initialUsers);
  const [syncRuns, setSyncRuns] = useState(initialSyncRuns);

  // Add connection form
  const [connLabel, setConnLabel] = useState("");
  const [teamId, setTeamId] = useState("");
  const [token, setToken] = useState("");
  const [expiresAt, setExpiresAt] = useState(defaultExpiryDate);
  const [addingConn, setAddingConn] = useState(false);

  // Rotate token modal
  const [rotatingConn, setRotatingConn] = useState<SafeFigmaConnection | null>(null);
  const [newToken, setNewToken] = useState("");
  const [newExpiry, setNewExpiry] = useState(defaultExpiryDate);
  const [savingRotate, setSavingRotate] = useState(false);

  // Folder selection state
  const [selectedFolderIds, setSelectedFolderIds] = useState<Set<string>>(
    () => new Set(initialFolders.filter((f) => f.is_selected).map((f) => f.id))
  );
  const [savingFolders, setSavingFolders] = useState(false);

  // Invite user form
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteName, setInviteName] = useState("");
  const [inviteRole, setInviteRole] = useState<"viewer" | "admin">("viewer");
  const [inviting, setInviting] = useState(false);

  // Sync trigger
  const [syncing, setSyncing] = useState(false);

  // Bulk token connect modal
  const [bulkModalOpen, setBulkModalOpen] = useState(false);

  const activeAdminCount = users.filter(
    (u) => u.role === "admin" && u.status !== "removed"
  ).length;

  async function refreshConnectionsAndFolders() {
    const [cRes, fRes] = await Promise.all([
      fetch("/api/admin/connections", { cache: "no-store" }),
      fetch("/api/admin/folders", { cache: "no-store" }),
    ]);
    if (cRes.ok) {
      const cData = await cRes.json();
      setConnections(cData.connections ?? []);
    }
    if (fRes.ok) {
      const fData = await fRes.json();
      const loaded = (fData.folders ?? []) as AdminFolder[];
      setFolders(loaded);
      setSelectedFolderIds(
        new Set(loaded.filter((f) => f.is_selected).map((f) => f.id))
      );
    }
  }

  async function handleAddConnection(e: React.FormEvent) {
    e.preventDefault();
    setAddingConn(true);
    try {
      const res = await fetch("/api/admin/connections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: connLabel.trim(),
          teamId: teamId.trim(),
          token: token.trim(),
          expiresAt,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Could not connect Figma token.");
        return;
      }
      toast.success(
        `Connected! Discovered ${data.discoveredFoldersCount ?? 0} top-level folder(s).`
      );
      setConnLabel("");
      setTeamId("");
      setToken("");
      setExpiresAt(defaultExpiryDate());
      await refreshConnectionsAndFolders();
      setTab("folders");
    } catch {
      toast.error("Network error connecting Figma.");
    } finally {
      setAddingConn(false);
    }
  }

  async function handleRotateToken(e: React.FormEvent) {
    e.preventDefault();
    if (!rotatingConn) return;
    setSavingRotate(true);
    try {
      const res = await fetch(`/api/admin/connections/${rotatingConn.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: newToken.trim(),
          expiresAt: newExpiry,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Could not replace token.");
        return;
      }
      toast.success("Token replaced without losing folders or notes.");
      setRotatingConn(null);
      setNewToken("");
      await refreshConnectionsAndFolders();
    } catch {
      toast.error("Network error replacing token.");
    } finally {
      setSavingRotate(false);
    }
  }

  async function handleDeleteConnection(id: string) {
    const res = await fetch(`/api/admin/connections/${id}`, { method: "DELETE" });
    if (!res.ok) {
      toast.error("Could not remove connection.");
      return;
    }
    toast.success("Connection removed");
    await refreshConnectionsAndFolders();
  }

  async function handleSaveFolders() {
    setSavingFolders(true);
    try {
      const res = await fetch("/api/admin/folders", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          selectedFolderIds: Array.from(selectedFolderIds),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Could not save folder selection.");
        return;
      }
      toast.success(
        `Updated board folders (${data.shown} shown, ${data.hidden} hidden). Notes preserved.`
      );
      await refreshConnectionsAndFolders();
    } finally {
      setSavingFolders(false);
    }
  }

  async function handleInviteUser(e: React.FormEvent) {
    e.preventDefault();
    setInviting(true);
    try {
      const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: inviteEmail.trim(),
          displayName: inviteName.trim(),
          role: inviteRole,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Could not invite user.");
        return;
      }
      toast.success(`Added ${inviteEmail.trim()} as ${inviteRole} — they can now sign in with Figma.`);
      setInviteEmail("");
      setInviteName("");
      const uRes = await fetch("/api/admin/users", { cache: "no-store" });
      if (uRes.ok) {
        const uData = await uRes.json();
        setUsers(uData.users ?? []);
      }
    } finally {
      setInviting(false);
    }
  }

  async function handleRoleChange(userId: string, role: "admin" | "viewer") {
    const res = await fetch(`/api/admin/users/${userId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error ?? "Could not update role.");
      return;
    }
    setUsers((prev) => prev.map((u) => (u.id === userId ? data.user : u)));
    toast.success("Role updated");
  }

  async function handleRemoveUser(userId: string) {
    const res = await fetch(`/api/admin/users/${userId}`, { method: "DELETE" });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error ?? "Could not remove user.");
      return;
    }
    setUsers((prev) =>
      prev.map((u) => (u.id === userId ? { ...u, status: "removed" } : u))
    );
    toast.success("Access revoked immediately. Notes were preserved.");
  }

  async function handleRunSync() {
    setSyncing(true);
    try {
      const res = await fetch("/api/sync", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error ?? "Sync failed.");
        return;
      }
      toast.success(`Sync status: ${data.run?.status}`);
      const sRes = await fetch("/api/sync", { cache: "no-store" });
      if (sRes.ok) {
        const sData = await sRes.json();
        setSyncRuns(sData.runs ?? []);
      }
      await refreshConnectionsAndFolders();
    } finally {
      setSyncing(false);
    }
  }

  const tabs: Array<{ id: AdminTab; label: string; icon: typeof KeyRound }> = [
    { id: "connections", label: "Figma connections", icon: KeyRound },
    { id: "folders", label: "Board folders", icon: FolderKanban },
    { id: "users", label: "Members & roles", icon: Users },
    { id: "sync", label: "Sync history", icon: RefreshCw },
  ];

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
              Admin console
            </h1>
            <Badge variant="accent">
              <Shield className="h-3 w-3" />
              Admin only
            </Badge>
          </div>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Tokens are encrypted with AES-256-GCM on the server and never sent to browsers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setBulkModalOpen(true)}
            className="border-[var(--accent)]/35 text-[var(--accent-text)] bg-[var(--accent-soft)]/50 hover:bg-[var(--accent-soft)]"
          >
            <KeyRound className="h-3.5 w-3.5" />
            Bulk connect token & teams
          </Button>
          <Button variant="primary" size="sm" onClick={handleRunSync} disabled={syncing}>
            {syncing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            Run sync now
          </Button>
        </div>
      </div>

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Admin sections"
        className="flex flex-wrap gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-1"
      >
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(t.id)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                active
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xs"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Connections Tab */}
      {tab === "connections" ? (
        <div className="space-y-5">
          <form
            onSubmit={handleAddConnection}
            className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4"
          >
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Connect a Figma personal access token
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                Create a PAT in Figma Settings → Security with <code className="font-mono">folders:read</code> scope only (no write scopes). Max expiry is 90 days.
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="conn-label">Label</Label>
                <Input
                  id="conn-label"
                  required
                  value={connLabel}
                  onChange={(e) => setConnLabel(e.target.value)}
                  placeholder="Product Design Team"
                />
              </div>
              <div>
                <Label htmlFor="conn-team">Team ID or Team URL</Label>
                <Input
                  id="conn-team"
                  required
                  value={teamId}
                  onChange={(e) => setTeamId(e.target.value)}
                  placeholder="https://www.figma.com/files/team/123456789/..."
                />
              </div>
              <div>
                <Label htmlFor="conn-token">Personal access token</Label>
                <Input
                  id="conn-token"
                  type="password"
                  required
                  autoComplete="off"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="figd_…"
                />
              </div>
              <div>
                <Label htmlFor="conn-expiry">Token expiry date</Label>
                <Input
                  id="conn-expiry"
                  type="date"
                  required
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                />
              </div>
            </div>

            <Button type="submit" variant="primary" size="sm" disabled={addingConn}>
              {addingConn ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              Verify & connect token
            </Button>
          </form>

          <div className="space-y-2.5">
            {connections.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] py-10 text-center text-xs text-[var(--text-tertiary)]">
                No Figma connections added yet.
              </p>
            ) : (
              connections.map((conn) => {
                const expiryState = getTokenExpiryState(conn.token_expires_at);
                const daysLeft = daysUntilDate(conn.token_expires_at);
                return (
                  <div
                    key={conn.id}
                    className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[var(--text-primary)]">
                          {conn.label}
                        </span>
                        <Badge
                          variant={
                            conn.token_status !== "active" || expiryState === "expired"
                              ? "danger"
                              : expiryState === "expiring_soon"
                                ? "warning"
                                : "success"
                          }
                        >
                          {conn.token_status !== "active"
                            ? conn.token_status
                            : expiryState === "expired"
                              ? "expired"
                              : expiryState === "expiring_soon"
                                ? `expires in ${daysLeft}d`
                                : "active"}
                        </Badge>
                      </div>
                      <p className="text-xs text-[var(--text-secondary)] font-mono">
                        Team {conn.team_id} · Token {conn.token_fingerprint} · Expires{" "}
                        {formatShortDate(conn.token_expires_at)}
                      </p>
                      {conn.owner_email ? (
                        <p className="text-[11px] text-[var(--text-tertiary)]">
                          Owner: {conn.owner_email} · Last synced:{" "}
                          {formatDateTime(conn.last_synced_at)}
                        </p>
                      ) : null}
                      {conn.last_error ? (
                        <p className="flex items-center gap-1.5 text-xs text-[var(--danger)] pt-1">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          {conn.last_error}
                        </p>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setRotatingConn(conn);
                          setNewExpiry(defaultExpiryDate());
                        }}
                      >
                        Replace token
                      </Button>
                      <Button
                        variant="dangerOutline"
                        size="icon"
                        className="h-8 w-8"
                        aria-label={`Delete connection ${conn.label}`}
                        onClick={() => handleDeleteConnection(conn.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : null}

      {/* Folders Tab */}
      {tab === "folders" ? (
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Choose folders to display on the board
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                Duplicate folders across admins appear once. Hiding a folder keeps all its notes.
                Subfolders created later inside a selected folder appear automatically after sync.
              </p>
            </div>
            <Button
              variant="primary"
              size="sm"
              disabled={savingFolders}
              onClick={handleSaveFolders}
            >
              {savingFolders ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              Save selection
            </Button>
          </div>

          {folders.length === 0 ? (
            <p className="rounded-xl border border-dashed border-[var(--border-subtle)] py-10 text-center text-xs text-[var(--text-tertiary)]">
              No folders discovered yet. Connect a Figma token first.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)]">
              {folders.map((folder) => {
                const checked = selectedFolderIds.has(folder.id);
                return (
                  <label
                    key={folder.id}
                    className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-[var(--bg-surface-hover)] cursor-pointer select-none"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          setSelectedFolderIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(folder.id)) next.delete(folder.id);
                            else next.add(folder.id);
                            return next;
                          });
                        }}
                        className="h-4 w-4 rounded accent-[var(--accent)]"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-[var(--text-primary)]">
                          {folder.name}
                        </p>
                        <p className="text-[11px] font-mono text-[var(--text-tertiary)]">
                          Team {folder.team_id} · Folder {folder.figma_folder_id}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Badge variant="neutral">
                        {folder.admin_tokens_with_access} token(s)
                      </Badge>
                      {folder.archived_at ? <Badge variant="warning">Archived</Badge> : null}
                    </div>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      ) : null}

      {/* Users Tab */}
      {tab === "users" ? (
        <div className="space-y-5">
          <form
            onSubmit={handleInviteUser}
            className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4"
          >
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Invite a team member
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                Sign-in is invite-only via Figma OAuth. Add your teammate’s Figma account email so they can sign in with Figma.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-[1fr_180px_140px]">
              <div>
                <Label htmlFor="invite-email">Email</Label>
                <Input
                  id="invite-email"
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="teammate@company.com"
                />
              </div>
              <div>
                <Label htmlFor="invite-name">Name (optional)</Label>
                <Input
                  id="invite-name"
                  value={inviteName}
                  onChange={(e) => setInviteName(e.target.value)}
                  placeholder="Jordan"
                />
              </div>
              <div>
                <Label htmlFor="invite-role">Role</Label>
                <select
                  id="invite-role"
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as "admin" | "viewer")}
                  className="h-9.5 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-sm text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                >
                  <option value="viewer">Viewer</option>
                  <option value="admin">Admin</option>
                </select>
              </div>
            </div>
            <Button type="submit" variant="primary" size="sm" disabled={inviting}>
              {inviting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <UserPlus className="h-3.5 w-3.5" />
              )}
              Send invite
            </Button>
          </form>

          <div className="divide-y divide-[var(--border-subtle)] rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
            {users.map((u) => {
              const isLastAdmin =
                u.role === "admin" && u.status !== "removed" && activeAdminCount <= 1;
              return (
                <div
                  key={u.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium text-[var(--text-primary)] truncate">
                        {u.display_name || u.email}
                      </span>
                      {u.id === currentUser.id ? <Badge variant="neutral">You</Badge> : null}
                      <Badge
                        variant={
                          u.status === "active"
                            ? "success"
                            : u.status === "invited"
                              ? "accent"
                              : "danger"
                        }
                      >
                        {u.status}
                      </Badge>
                    </div>
                    <p className="text-xs text-[var(--text-secondary)] truncate">{u.email}</p>
                  </div>

                  {u.status !== "removed" ? (
                    <div className="flex items-center gap-2 shrink-0">
                      <select
                        value={u.role}
                        disabled={isLastAdmin}
                        onChange={(e) =>
                          handleRoleChange(u.id, e.target.value as "admin" | "viewer")
                        }
                        aria-label={`Role for ${u.email}`}
                        className="h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-primary)] disabled:opacity-50"
                      >
                        <option value="viewer">Viewer</option>
                        <option value="admin">Admin</option>
                      </select>
                      <Button
                        variant="dangerOutline"
                        size="sm"
                        disabled={isLastAdmin}
                        title={
                          isLastAdmin
                            ? "The last admin cannot be removed or demoted."
                            : "Remove access immediately (notes are kept)"
                        }
                        onClick={() => handleRemoveUser(u.id)}
                      >
                        Remove
                      </Button>
                    </div>
                  ) : (
                    <span className="text-[11px] text-[var(--text-tertiary)]">
                      Notes preserved
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Sync History Tab */}
      {tab === "sync" ? (
        <div className="space-y-3">
          {syncRuns.length === 0 ? (
            <p className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] py-10 text-center text-xs text-[var(--text-tertiary)]">
              No sync runs recorded yet.
            </p>
          ) : (
            syncRuns.map((run) => (
              <div
                key={run.id}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge
                      variant={
                        run.status === "completed"
                          ? "success"
                          : run.status === "failed"
                            ? "danger"
                            : run.status === "waiting_rate_limit" ||
                                run.status === "completed_with_errors"
                              ? "warning"
                              : "accent"
                      }
                    >
                      {run.status === "completed" ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : null}
                      {run.status.replaceAll("_", " ")}
                    </Badge>
                    <span className="text-xs font-medium text-[var(--text-secondary)]">
                      {run.trigger_source} · {formatDateTime(run.started_at)}
                    </span>
                  </div>
                  <span className="text-xs font-mono text-[var(--text-tertiary)]">
                    {run.completed_tasks}/{run.total_tasks} tasks · {run.items_synced} synced
                    {run.items_archived > 0 ? ` · ${run.items_archived} archived` : ""}
                  </span>
                </div>
                {run.errors && run.errors.length > 0 ? (
                  <ul className="space-y-1 rounded-lg bg-[var(--bg-subtle)] p-2.5 text-[11px] font-mono text-[var(--danger)]">
                    {run.errors.slice(0, 5).map((err, idx) => (
                      <li key={idx}>
                        [{err.status_code ?? "err"}] {err.task_type} ({err.target_id}):{" "}
                        {err.message}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ))
          )}
        </div>
      ) : null}

      {/* Replace token dialog */}
      <Dialog
        open={Boolean(rotatingConn)}
        onOpenChange={(open) => !open && setRotatingConn(null)}
      >
        <DialogContent
          title={rotatingConn ? `Replace token for ${rotatingConn.label}` : "Replace token"}
          description="Verify and rotate your PAT without losing any folders, order, or notes."
        >
          <form onSubmit={handleRotateToken} className="space-y-3 mt-2">
            <div>
              <Label htmlFor="rotate-token">New personal access token</Label>
              <Input
                id="rotate-token"
                type="password"
                required
                autoComplete="off"
                value={newToken}
                onChange={(e) => setNewToken(e.target.value)}
                placeholder="figd_…"
              />
            </div>
            <div>
              <Label htmlFor="rotate-expiry">New expiry date</Label>
              <Input
                id="rotate-expiry"
                type="date"
                required
                value={newExpiry}
                onChange={(e) => setNewExpiry(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" size="sm" onClick={() => setRotatingConn(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="sm" disabled={savingRotate}>
                {savingRotate ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                Verify & save
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      {/* Bulk connect modal (admin only) */}
      <ConnectTokenModal
        open={bulkModalOpen}
        onOpenChange={setBulkModalOpen}
        onConnected={async () => {
          await refreshConnectionsAndFolders();
        }}
      />
    </main>
  );
}
