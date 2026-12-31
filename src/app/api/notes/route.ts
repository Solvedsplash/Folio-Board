import { NextResponse, type NextRequest } from "next/server";
import { requireActiveUserApi } from "@/lib/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createNoteSchema } from "@/lib/validation";
import type { NoteRow } from "@/types/database";

export async function GET(request: NextRequest) {
  const auth = await requireActiveUserApi();
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const targetType = searchParams.get("targetType");
  const targetFigmaId = searchParams.get("targetFigmaId")?.trim();

  if (
    (targetType !== "folder" && targetType !== "file") ||
    !targetFigmaId ||
    targetFigmaId.length > 200
  ) {
    return NextResponse.json({ error: "Invalid target query." }, { status: 400 });
  }

  const db = createSupabaseAdminClient();
  const { data, error } = await db
    .from("notes")
    .select(
      "id, target_type, target_figma_id, author_id, body, version, created_at, updated_at, author:users!notes_author_id_fkey(id, email, display_name, status)"
    )
    .eq("target_type", targetType)
    .eq("target_figma_id", targetFigmaId)
    .order("created_at", { ascending: false });

  if (error) {
    return NextResponse.json({ error: "Could not load notes." }, { status: 500 });
  }

  return NextResponse.json({ notes: (data ?? []) as unknown as NoteRow[] });
}

export async function POST(request: NextRequest) {
  const auth = await requireActiveUserApi();
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = createNoteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid note." },
      { status: 400 }
    );
  }

  const db = createSupabaseAdminClient();
  const { data, error } = await db
    .from("notes")
    .insert({
      target_type: parsed.data.targetType,
      target_figma_id: parsed.data.targetFigmaId,
      author_id: auth.user.id,
      body: parsed.data.body,
      version: 1,
    })
    .select(
      "id, target_type, target_figma_id, author_id, body, version, created_at, updated_at, author:users!notes_author_id_fkey(id, email, display_name, status)"
    )
    .single();

  if (error || !data) {
    return NextResponse.json({ error: "Could not save note." }, { status: 500 });
  }

  return NextResponse.json({ note: data }, { status: 201 });
}
