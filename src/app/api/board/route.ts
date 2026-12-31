import { NextResponse, type NextRequest } from "next/server";
import { requireActiveUserApi } from "@/lib/auth";
import { loadBoardData } from "@/lib/board-data";

export async function GET(request: NextRequest) {
  const auth = await requireActiveUserApi();
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(request.url);
  const teamId = searchParams.get("teamId")?.trim() || undefined;
  if (teamId && !/^\d+$/.test(teamId)) {
    return NextResponse.json({ error: "Invalid teamId." }, { status: 400 });
  }

  const data = await loadBoardData(teamId);
  return NextResponse.json(data);
}
