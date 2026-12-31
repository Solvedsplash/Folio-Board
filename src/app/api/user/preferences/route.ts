import { NextResponse, type NextRequest } from "next/server";
import { requireActiveUserApi } from "@/lib/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { linkPreferenceSchema } from "@/lib/validation";

export async function PATCH(request: NextRequest) {
  const auth = await requireActiveUserApi();
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = linkPreferenceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid preference." },
      { status: 400 }
    );
  }

  const db = createSupabaseAdminClient();
  const { error } = await db
    .from("users")
    .update({ link_preference: parsed.data.linkPreference })
    .eq("id", auth.user.id);

  if (error) {
    return NextResponse.json({ error: "Could not save preference." }, { status: 500 });
  }

  return NextResponse.json({ ok: true, linkPreference: parsed.data.linkPreference });
}
