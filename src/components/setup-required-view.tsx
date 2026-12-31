import { KeyRound, Terminal } from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { ThemeToggle } from "@/components/theme-toggle";

export function SetupRequiredView() {
  return (
    <div className="min-h-screen flex flex-col">
      <header className="flex h-14 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5">
        <BrandLogo />
        <ThemeToggle />
      </header>

      <main className="mx-auto flex flex-1 w-full max-w-xl flex-col justify-center px-5 py-12">
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 shadow-[var(--shadow-card)] space-y-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
                Finish environment setup
              </h1>
              <p className="text-xs text-[var(--text-secondary)]">
                FolioBoard never falls back to mock data. Connect Supabase to launch your board.
              </p>
            </div>
          </div>

          <ol className="space-y-3 text-xs leading-relaxed text-[var(--text-secondary)] list-decimal list-inside">
            <li>
              Copy <code className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[var(--text-primary)]">.env.example</code> to{" "}
              <code className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[var(--text-primary)]">.env.local</code> and fill in your Supabase URL, publishable/anon key, secret/service-role key,{" "}
              <code className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[var(--text-primary)]">ADMIN_EMAILS</code>,{" "}
              <code className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[var(--text-primary)]">TOKEN_ENCRYPTION_KEY</code>, and{" "}
              <code className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[var(--text-primary)]">CRON_SECRET</code>.
            </li>
            <li>
              Apply <code className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[var(--text-primary)]">supabase/migrations/0001_initial_schema.sql</code> in your Supabase SQL editor.
            </li>
            <li>
              Run the live Figma API gate script with your PAT (<code className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[var(--text-primary)]">folders:read</code>) before onboarding your team.
            </li>
          </ol>

          <div className="rounded-xl bg-[var(--bg-subtle)] p-3 font-mono text-[11px] text-[var(--text-primary)] flex items-start gap-2">
            <Terminal className="h-3.5 w-3.5 mt-0.5 shrink-0 text-[var(--accent)]" />
            <span className="break-all">npm run gate:figma</span>
          </div>
        </div>
      </main>
    </div>
  );
}
