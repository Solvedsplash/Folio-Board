import { NextResponse, type NextRequest } from "next/server";
import { getCronSecret, isServerAdminConfigured } from "@/lib/env";
import { safeEqualStrings } from "@/lib/crypto";
import { processSyncRunSlice, startOrGetSyncRun } from "@/lib/sync-engine";
import { sanitizeErrorMessage } from "@/lib/utils";

export const maxDuration = 60;

async function handleCron(request: NextRequest) {
  if (!isServerAdminConfigured()) {
    return NextResponse.json(
      { error: "Supabase admin environment is not configured." },
      { status: 503 }
    );
  }

  const expectedSecret = getCronSecret();
  if (!expectedSecret) {
    return NextResponse.json(
      { error: "CRON_SECRET is not configured on the server." },
      { status: 503 }
    );
  }

  const authHeader = request.headers.get("authorization") ?? "";
  const expectedHeader = `Bearer ${expectedSecret}`;

  if (!safeEqualStrings(authHeader, expectedHeader)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const { run } = await startOrGetSyncRun({
      triggeredBy: null,
      triggerSource: "cron",
    });
    const updated = await processSyncRunSlice(run.id, 45_000);
    return NextResponse.json({
      ok: true,
      runId: updated.id,
      status: updated.status,
      completedTasks: updated.completed_tasks,
      totalTasks: updated.total_tasks,
      itemsSynced: updated.items_synced,
      itemsArchived: updated.items_archived,
      nextRetryAt: updated.next_retry_at,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: sanitizeErrorMessage(err) },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  return handleCron(request);
}

export async function POST(request: NextRequest) {
  return handleCron(request);
}
