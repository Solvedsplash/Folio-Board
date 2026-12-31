import { redirect } from "next/navigation";
import { getAuthenticatedAppUser } from "@/lib/auth";
import { isServerAdminConfigured, isSupabaseConfigured } from "@/lib/env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { AppHeader } from "@/components/app-header";
import { ArchivedClient } from "@/components/archived-client";
import { SetupRequiredView } from "@/components/setup-required-view";
import type { FileRow, FolderRow } from "@/types/database";

export const dynamic = "force-dynamic";

export default async function ArchivedPage() {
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

  const db = createSupabaseAdminClient();
  const [foldersRes, filesRes, notesRes] = await Promise.all([
    db
      .from("folders")
      .select("*")
      .not("archived_at", "is", null)
      .order("archived_at", { ascending: false }),
    db
      .from("files")
      .select("*")
      .not("archived_at", "is", null)
      .order("archived_at", { ascending: false }),
    db.from("notes").select("target_type, target_figma_id"),
  ]);

  const counts = new Map<string, number>();
  for (const n of notesRes.data ?? []) {
    const key = `${n.target_type}:${n.target_figma_id}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const folders = ((foldersRes.data ?? []) as FolderRow[]).map((f) => ({
    ...f,
    note_count: counts.get(`folder:${f.figma_folder_id}`) ?? 0,
  }));
  const files = ((filesRes.data ?? []) as FileRow[]).map((f) => ({
    ...f,
    note_count: counts.get(`file:${f.file_key}`) ?? 0,
  }));

  return (
    <div className="min-h-screen flex flex-col">
      <AppHeader
        userEmail={auth.user.email}
        userRole={auth.user.role}
        displayName={auth.user.display_name}
      />
      <ArchivedClient
        initialFolders={folders}
        initialFiles={files}
        currentUser={auth.user}
      />
    </div>
  );
}
