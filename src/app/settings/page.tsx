import { redirect } from "next/navigation";
import { getAuthenticatedAppUser } from "@/lib/auth";
import { isServerAdminConfigured, isSupabaseConfigured } from "@/lib/env";
import { AppHeader } from "@/components/app-header";
import { SettingsClient } from "@/components/settings-client";
import { SetupRequiredView } from "@/components/setup-required-view";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  if (!isSupabaseConfigured() || !isServerAdminConfigured()) {
    return <SetupRequiredView />;
  }

  const auth = await getAuthenticatedAppUser();
  if (!auth.ok) {
    if (auth.status === 401) redirect("/login");
    return (
      <div className="min-h-screen flex items-center justify-center p-6 text-sm text-[var(--text-secondary)]">
        {auth.error}
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col">
      <AppHeader
        userEmail={auth.user.email}
        userRole={auth.user.role}
        displayName={auth.user.display_name}
      />
      <SettingsClient currentUser={auth.user} />
    </div>
  );
}
