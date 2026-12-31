import { NextResponse } from "next/server";
import { requireActiveUserApi, requireAdminApi } from "@/lib/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { processSyncRunSlice, startOrGetSyncRun } from "@/lib/sync-engine";
import { sanitizeErrorMessage } from "@/lib/utils";
import type { SyncRunRow } from "@/types/database";

export const maxDuration = 60;

export async function GET() {
  const auth = await requireActiveUserApi();
  if (!auth.ok) return auth.response;

  const db = createSupabaseAdminClient();
  const { data } = await db
    .from("sync_runs")
    .select("*")
    .order("started_at", { ascending: false })
    .limit(15);

  const runs = (data ?? []) as SyncRunRow[];
  const lastSuccessful =
    runs.find((r) => r.status === "completed" || r.status === "completed_with_errors")
      ?.finished_at ?? null;
  const activeRun =
    runs.find((r) =>
      ["queued", "running", "waiting_rate_limit", "paused"].includes(r.status)
    ) ?? null;

  return NextResponse.json({
    activeRun,
    lastSuccessfulSyncAt: lastSuccessful,
    runs,
  });
}

export async function POST() {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;

  try {
    const { run, created } = await startOrGetSyncRun({
      triggeredBy: auth.user.id,
      triggerSource: "manual",
    });

    const updated = await processSyncRunSlice(run.id, 25_000);
    return NextResponse.json({
      ok: true,
      created,
      run: updated,
    });
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeErrorMessage(err) },
      { status: 400 }
    );
  }
}
