import { redirect } from "next/navigation";
import { getAuthenticatedAppUser } from "@/lib/auth";
import { isServerAdminConfigured, isSupabaseConfigured } from "@/lib/env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { AppHeader } from "@/components/app-header";
import { AdminClient } from "@/components/admin-client";
import { SetupRequiredView } from "@/components/setup-required-view";
import type {
  AppUser,
  FolderRow,
  SafeFigmaConnection,
  SyncRunRow,
} from "@/types/database";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  if (!isSupabaseConfigured() || !isServerAdminConfigured()) {
    return <SetupRequiredView />;
  }

  const auth = await getAuthenticatedAppUser();
  if (!auth.ok) {
    if (auth.status === 401) redirect("/login");
    return (
      <div className="min-h-screen flex items-center justify-center p-6 text-sm text-[var(--text-secondary)]">
        {auth.error}
      </div>
    );
  }

  if (auth.user.role !== "admin") {
    return (
      <div className="min-h-screen flex flex-col">
        <AppHeader
          userEmail={auth.user.email}
          userRole={auth.user.role}
          displayName={auth.user.display_name}
        />
        <main className="mx-auto flex flex-1 max-w-md flex-col items-center justify-center px-6 text-center space-y-2">
          <h1 className="text-lg font-semibold text-[var(--text-primary)]">
            Admin access required
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Only admins can connect Figma tokens, manage board folders, invite members,
            or trigger syncs.
          </p>
        </main>
      </div>
    );
  }

  const db = createSupabaseAdminClient();
  const [connsRes, foldersRes, fcRes, usersRes, runsRes] = await Promise.all([
    db
      .from("figma_connections")
      .select(
        "id, admin_user_id, label, team_id, token_fingerprint, token_expires_at, token_status, last_error, last_checked_at, last_synced_at, rate_limit_reset_at, created_at, updated_at, owner:users!figma_connections_admin_user_id_fkey(email)"
      )
      .order("created_at", { ascending: false }),
    db
      .from("folders")
      .select("*")
      .is("parent_folder_id", null)
      .order("team_id", { ascending: true })
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true }),
    db.from("folder_connections").select("folder_id, has_access"),
    db
      .from("users")
      .select("*")
      .order("status", { ascending: true })
      .order("role", { ascending: true })
      .order("created_at", { ascending: true }),
    db
      .from("sync_runs")
      .select("*")
      .order("started_at", { ascending: false })
      .limit(20),
  ]);

  const connections: SafeFigmaConnection[] = (connsRes.data ?? []).map((row) => ({
    id: row.id as string,
    admin_user_id: row.admin_user_id as string,
    label: row.label as string,
    team_id: row.team_id as string,
    token_fingerprint: row.token_fingerprint as string,
    token_expires_at: row.token_expires_at as string,
    token_status: row.token_status as SafeFigmaConnection["token_status"],
    last_error: row.last_error as string | null,
    last_checked_at: row.last_checked_at as string | null,
    last_synced_at: row.last_synced_at as string | null,
    rate_limit_reset_at: row.rate_limit_reset_at as string | null,
    created_at: row.created_at as string,
    updated_at: row.updated_at as string,
    owner_email: (row as unknown as { owner?: { email?: string } }).owner?.email,
  }));

  const accessCount = new Map<string, number>();
  for (const row of fcRes.data ?? []) {
    if (row.has_access) {
      const id = row.folder_id as string;
      accessCount.set(id, (accessCount.get(id) ?? 0) + 1);
    }
  }

  const folders = ((foldersRes.data ?? []) as FolderRow[]).map((f) => ({
    ...f,
    admin_tokens_with_access: accessCount.get(f.id) ?? 0,
  }));

  return (
    <div className="min-h-screen flex flex-col">
      <AppHeader
        userEmail={auth.user.email}
        userRole={auth.user.role}
        displayName={auth.user.display_name}
      />
      <AdminClient
        currentUser={auth.user}
        initialConnections={connections}
        initialFolders={folders}
        initialUsers={(usersRes.data ?? []) as AppUser[]}
        initialSyncRuns={(runsRes.data ?? []) as SyncRunRow[]}
      />
    </div>
  );
}
