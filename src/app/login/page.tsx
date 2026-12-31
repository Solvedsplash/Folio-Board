import { redirect } from "next/navigation";
import { BrandLogo } from "@/components/brand-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { LoginForm } from "@/components/login-form";
import { SetupRequiredView } from "@/components/setup-required-view";
import { getAuthenticatedAppUser } from "@/lib/auth";
import { isServerAdminConfigured, isSupabaseConfigured } from "@/lib/env";

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  if (!isSupabaseConfigured() || !isServerAdminConfigured()) {
    return <SetupRequiredView />;
  }

  const auth = await getAuthenticatedAppUser();
  if (auth.ok) {
    redirect("/");
  }

  const params = await searchParams;

  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex h-14 items-center justify-between px-5">
        <BrandLogo />
        <ThemeToggle />
      </header>

      <main className="mx-auto flex flex-1 w-full max-w-sm flex-col justify-center px-5 pb-16">
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 shadow-[var(--shadow-card)] space-y-5">
          <div className="space-y-1">
            <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
              Sign in to FolioBoard
            </h1>
            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
              Browse your team’s indexed Figma folders, files, and private review notes.
            </p>
          </div>
          <LoginForm initialError={params.error} />
        </div>
      </main>
    </div>
  );
}
