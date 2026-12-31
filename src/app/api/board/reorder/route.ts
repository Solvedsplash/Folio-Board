import { NextResponse, type NextRequest } from "next/server";
import { requireAdminApi } from "@/lib/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { reorderCardsSchema, reorderColumnsSchema } from "@/lib/validation";

export async function POST(request: NextRequest) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const db = createSupabaseAdminClient();

  if (
    typeof body === "object" &&
    body !== null &&
    "type" in body &&
    (body as { type?: unknown }).type === "columns"
  ) {
    const parsed = reorderColumnsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid column order payload." }, { status: 400 });
    }

    const updates = parsed.data.folderIds.map((id, index) =>
      db
        .from("folders")
        .update({ sort_order: index })
        .eq("id", id)
        .is("parent_folder_id", null)
    );
    await Promise.all(updates);
    return NextResponse.json({ ok: true });
  }

  if (
    typeof body === "object" &&
    body !== null &&
    "type" in body &&
    (body as { type?: unknown }).type === "cards"
  ) {
    const parsed = reorderCardsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid card order payload." }, { status: 400 });
    }

    const updates = parsed.data.fileIds.map((id, index) =>
      db
        .from("files")
        .update({ sort_order: index })
        .eq("id", id)
        .eq("folder_id", parsed.data.folderId)
    );
    await Promise.all(updates);
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Invalid reorder type." }, { status: 400 });
}
