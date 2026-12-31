import { NextResponse, type NextRequest } from "next/server";
import { requireActiveUserApi } from "@/lib/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { isSafeImageUrl } from "@/lib/figma-urls";

/**
 * Authenticated thumbnail proxy:
 * 1. Verifies the caller is an active invited user.
 * 2. Serves cached thumbnail bytes from private Supabase Storage bucket `thumbnails`
 *    (immune to Figma pre-signed URL expiration).
 * 3. Falls back to fetching the latest stored `thumbnail_url` server-side if not cached yet.
 */
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ fileKey: string }> }
) {
  const auth = await requireActiveUserApi();
  if (!auth.ok) return auth.response;

  const { fileKey } = await context.params;
  if (!fileKey || fileKey.length > 200 || /[^A-Za-z0-9_-]/.test(fileKey)) {
    return NextResponse.json({ error: "Invalid file key." }, { status: 400 });
  }

  const db = createSupabaseAdminClient();
  const { data: file } = await db
    .from("files")
    .select("thumbnail_storage_path, thumbnail_url")
    .eq("file_key", fileKey)
    .maybeSingle<{
      thumbnail_storage_path: string | null;
      thumbnail_url: string | null;
    }>();

  if (!file) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }

  if (file.thumbnail_storage_path) {
    const dl = await db.storage
      .from("thumbnails")
      .download(file.thumbnail_storage_path);
    if (!dl.error && dl.data) {
      const contentType = dl.data.type || "image/png";
      const bytes = await dl.data.arrayBuffer();
      return new NextResponse(bytes, {
        status: 200,
        headers: {
          "Content-Type": contentType,
          "Cache-Control": "private, max-age=3600",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
  }

  if (file.thumbnail_url && isSafeImageUrl(file.thumbnail_url)) {
    try {
      const upstream = await fetch(file.thumbnail_url, {
        signal: AbortSignal.timeout(8_000),
      });
      if (upstream.ok) {
        const contentType = upstream.headers.get("content-type") ?? "image/png";
        if (contentType.startsWith("image/")) {
          const bytes = await upstream.arrayBuffer();
          return new NextResponse(bytes, {
            status: 200,
            headers: {
              "Content-Type": contentType,
              "Cache-Control": "private, max-age=1800",
              "X-Content-Type-Options": "nosniff",
            },
          });
        }
      }
    } catch {
      // Fall through to 404 so card gracefully renders the no-thumbnail state
    }
  }

  return NextResponse.json({ error: "Thumbnail unavailable." }, { status: 404 });
}
