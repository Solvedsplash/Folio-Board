import { notFound, redirect } from "next/navigation";
import { getAuthenticatedAppUser } from "@/lib/auth";
import { isServerAdminConfigured, isSupabaseConfigured } from "@/lib/env";
import { loadBoardData } from "@/lib/board-data";
import { AppHeader } from "@/components/app-header";
import { BoardClient } from "@/components/board-client";
import { SetupRequiredView } from "@/components/setup-required-view";

export const dynamic = "force-dynamic";

export default async function TeamBoardPage({
  params,
}: {
  params: Promise<{ teamId: string }>;
}) {
  if (!isSupabaseConfigured() || !isServerAdminConfigured()) {
    return <SetupRequiredView />;
  }

  const { teamId } = await params;
  if (!/^\d+$/.test(teamId)) {
    notFound();
  }

  const auth = await getAuthenticatedAppUser();
  if (!auth.ok) {
    if (auth.status === 401) {
      redirect("/login");
    }
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 text-center space-y-3">
          <h1 className="text-lg font-semibold text-[var(--text-primary)]">
            Access denied
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">{auth.error}</p>
        </div>
      </div>
    );
  }

  const boardData = await loadBoardData(teamId);

  return (
    <div className="flex min-h-screen flex-col">
      <AppHeader
        userEmail={auth.user.email}
        userRole={auth.user.role}
        displayName={auth.user.display_name}
      />
      <BoardClient
        initialData={boardData}
        currentUser={auth.user}
        teamId={teamId}
        teamName={boardData.team_name}
      />
    </div>
  );
}
