import { NextResponse, type NextRequest } from "next/server";
import { requireActiveUserApi } from "@/lib/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { updateNoteSchema, uuidSchema } from "@/lib/validation";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireActiveUserApi();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid note ID." }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = updateNoteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid note update." },
      { status: 400 }
    );
  }

  const db = createSupabaseAdminClient();
  const { data: existing } = await db
    .from("notes")
    .select("id, author_id, version, body, updated_at")
    .eq("id", id)
    .maybeSingle<{
      id: string;
      author_id: string;
      version: number;
      body: string;
      updated_at: string;
    }>();

  if (!existing) {
    return NextResponse.json({ error: "Note not found." }, { status: 404 });
  }

  if (existing.author_id !== auth.user.id) {
    return NextResponse.json(
      { error: "You can only edit your own notes." },
      { status: 403 }
    );
  }

  if (existing.version !== parsed.data.version) {
    return NextResponse.json(
      {
        error:
          "This note was updated since you opened it. Your draft has been kept — review the latest version and save again.",
        code: "VERSION_CONFLICT",
        latest: existing,
      },
      { status: 409 }
    );
  }

  // Atomic optimistic lock update
  const { data: updated, error } = await db
    .from("notes")
    .update({
      body: parsed.data.body,
      version: existing.version + 1,
    })
    .eq("id", id)
    .eq("version", existing.version)
    .eq("author_id", auth.user.id)
    .select(
      "id, target_type, target_figma_id, author_id, body, version, created_at, updated_at, author:users!notes_author_id_fkey(id, email, display_name, status)"
    )
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: "Could not update note." }, { status: 500 });
  }

  if (!updated) {
    return NextResponse.json(
      {
        error:
          "This note changed concurrently. Your draft has been kept — reload the note before saving again.",
        code: "VERSION_CONFLICT",
      },
      { status: 409 }
    );
  }

  return NextResponse.json({ note: updated });
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireActiveUserApi();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid note ID." }, { status: 400 });
  }

  const db = createSupabaseAdminClient();
  const { data: existing } = await db
    .from("notes")
    .select("id, author_id")
    .eq("id", id)
    .maybeSingle<{ id: string; author_id: string }>();

  if (!existing) {
    return NextResponse.json({ error: "Note not found." }, { status: 404 });
  }

  if (existing.author_id !== auth.user.id && auth.user.role !== "admin") {
    return NextResponse.json(
      { error: "Only the author or an admin can delete this note." },
      { status: 403 }
    );
  }

  const { error } = await db.from("notes").delete().eq("id", id);
  if (error) {
    return NextResponse.json({ error: "Could not delete note." }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
