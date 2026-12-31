import { NextResponse, type NextRequest } from "next/server";
import { requireAdminApi } from "@/lib/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { folderSelectionSchema } from "@/lib/validation";
import type { FolderRow } from "@/types/database";

export async function GET() {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  const db = createSupabaseAdminClient();
  const [foldersRes, fcRes] = await Promise.all([
    db
      .from("folders")
      .select("*")
      .is("parent_folder_id", null)
      .order("team_id", { ascending: true })
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true }),
    db.from("folder_connections").select("folder_id, connection_id, has_access"),
  ]);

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

  return NextResponse.json({ folders });
}

export async function PATCH(request: NextRequest) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = folderSelectionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid folder selection." },
      { status: 400 }
    );
  }

  const selectedSet = new Set(parsed.data.selectedFolderIds);
  const db = createSupabaseAdminClient();

  // Load all top-level folders
  const { data: topFolders } = await db
    .from("folders")
    .select("id")
    .is("parent_folder_id", null);

  const toShow: string[] = [];
  const toHide: string[] = [];
  for (const row of topFolders ?? []) {
    const id = row.id as string;
    if (selectedSet.has(id)) toShow.push(id);
    else toHide.push(id);
  }

  // Removing a folder hides it and preserves all its notes!
  if (toShow.length > 0) {
    await db
      .from("folders")
      .update({ is_selected: true, is_visible: true })
      .in("id", toShow);
    await db
      .from("folders")
      .update({ is_visible: true })
      .in("root_folder_id", toShow);
  }

  if (toHide.length > 0) {
    await db
      .from("folders")
      .update({ is_selected: false, is_visible: false })
      .in("id", toHide);
    await db
      .from("folders")
      .update({ is_visible: false })
      .in("root_folder_id", toHide);
  }

  return NextResponse.json({ ok: true, shown: toShow.length, hidden: toHide.length });
}
