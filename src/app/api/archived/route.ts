import { NextResponse } from "next/server";
import { requireActiveUserApi } from "@/lib/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { FileRow, FolderRow } from "@/types/database";

export async function GET() {
  const auth = await requireActiveUserApi();
  if (!auth.ok) return auth.response;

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

  const archivedFolders = ((foldersRes.data ?? []) as FolderRow[]).map((f) => ({
    ...f,
    note_count: counts.get(`folder:${f.figma_folder_id}`) ?? 0,
  }));

  const archivedFiles = ((filesRes.data ?? []) as FileRow[]).map((f) => ({
    ...f,
    note_count: counts.get(`file:${f.file_key}`) ?? 0,
  }));

  return NextResponse.json({
    folders: archivedFolders,
    files: archivedFiles,
  });
}
