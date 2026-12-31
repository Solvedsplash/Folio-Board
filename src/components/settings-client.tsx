"use client";

import { useState } from "react";
import { Check, ExternalLink, Info, Laptop, MessageSquare } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { AppUser, LinkPreference } from "@/types/database";

const OPTIONS: Array<{
  value: LinkPreference;
  title: string;
  description: string;
  icon: typeof Laptop;
}> = [
  {
    value: "ask",
    title: "Ask every time",
    description:
      "Tries figma:// and shows a small dialog with both Open Figma desktop and Continue in browser.",
    icon: MessageSquare,
  },
  {
    value: "desktop",
    title: "Figma desktop app",
    description:
      "Attempts figma:// immediately and shows a small browser fallback link in case desktop isn’t installed.",
    icon: Laptop,
  },
  {
    value: "browser",
    title: "Web browser",
    description: "Opens https://www.figma.com/... directly in a new tab.",
    icon: ExternalLink,
  },
];

export function SettingsClient({ currentUser }: { currentUser: AppUser }) {
  const [pref, setPref] = useState<LinkPreference>(currentUser.link_preference);
  const [saving, setSaving] = useState(false);

  async function selectPref(next: LinkPreference) {
    setPref(next);
    setSaving(true);
    try {
      const res = await fetch("/api/user/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ linkPreference: next }),
      });
      if (!res.ok) {
        toast.error("Could not save preference.");
        return;
      }
      toast.success("Preference updated");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-8 sm:px-6 space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
          Settings
        </h1>
        <p className="mt-1 text-sm text-[var(--text-secondary)]">
          Personalize how Figma links open from your board.
        </p>
      </div>

      <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">Account</h2>
            <p className="text-xs text-[var(--text-secondary)]">{currentUser.email}</p>
          </div>
          <Badge variant={currentUser.role === "admin" ? "accent" : "neutral"}>
            {currentUser.role}
          </Badge>
        </div>
      </section>

      <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            When clicking a file name
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            Hold Ctrl or Cmd while clicking to always open in the browser.
          </p>
        </div>

        <div className="grid gap-2.5">
          {OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const selected = pref === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                disabled={saving}
                onClick={() => selectPref(opt.value)}
                className={cn(
                  "flex items-start gap-3 rounded-xl border p-3.5 text-left transition-all cursor-pointer",
                  selected
                    ? "border-[var(--accent)] bg-[var(--accent-soft)]/50"
                    : "border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]"
                )}
              >
                <div
                  className={cn(
                    "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg",
                    selected
                      ? "bg-[var(--accent)] text-white"
                      : "bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                  )}
                >
                  <Icon className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[var(--text-primary)]">
                      {opt.title}
                    </span>
                    {selected ? (
                      <Check className="h-4 w-4 text-[var(--accent)]" />
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {opt.description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>

        <div className="flex items-start gap-2 rounded-xl bg-[var(--bg-subtle)] p-3 text-xs text-[var(--text-secondary)]">
          <Info className="h-4 w-4 shrink-0 mt-0.5 text-[var(--accent)]" />
          <p>
            A link in FolioBoard never grants Figma access. If Figma displays a locked screen,
            click <strong>Request access</strong> in Figma to notify the file owner.
          </p>
        </div>
      </section>
    </main>
  );
}
