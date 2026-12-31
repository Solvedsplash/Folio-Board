"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export function LoginForm({ initialError }: { initialError?: string }) {
  const [submitting, setSubmitting] = useState(false);

  async function handleFigmaSignIn() {
    setSubmitting(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const redirectTo = `${window.location.origin}/api/auth/callback`;
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "figma",
        options: {
          redirectTo,
        },
      });
      if (error) {
        toast.error(error.message || "Could not start Figma sign-in.");
        setSubmitting(false);
      }
    } catch {
      toast.error("Could not start Figma sign-in. Check Supabase configuration.");
      setSubmitting(false);
    }
  }

  const errorMessage =
    initialError === "not_invited"
      ? "Your Figma account email has not been invited to FolioBoard. Ask an admin to invite you."
      : initialError === "removed"
        ? "Your access to FolioBoard has been removed."
        : initialError === "auth_callback_failed"
          ? "Figma sign-in could not be completed. Please try again."
          : initialError
            ? "Could not complete sign-in. Please try again."
            : null;

  return (
    <div className="space-y-4">
      {errorMessage ? (
        <div className="rounded-lg border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]">
          {errorMessage}
        </div>
      ) : null}

      <Button
        type="button"
        variant="primary"
        size="lg"
        className="w-full"
        disabled={submitting}
        onClick={handleFigmaSignIn}
      >
        {submitting ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <svg
            viewBox="0 0 24 24"
            className="h-4 w-4"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M8.5 2h3.5v6.5H8.5a3.25 3.25 0 1 1 0-6.5Z"
              fill="currentColor"
            />
            <path
              d="M12 2h3.5a3.25 3.25 0 1 1 0 6.5H12V2Z"
              fill="currentColor"
              opacity="0.85"
            />
            <path
              d="M12 8.5h3.5a3.25 3.25 0 1 1 0 6.5H12V8.5Z"
              fill="currentColor"
              opacity="0.7"
            />
            <path
              d="M8.5 8.5H12V15H8.5a3.25 3.25 0 1 1 0-6.5Z"
              fill="currentColor"
              opacity="0.85"
            />
            <path
              d="M8.5 15H12v3.25a3.25 3.25 0 1 1-3.5-3.25Z"
              fill="currentColor"
              opacity="0.7"
            />
          </svg>
        )}
        Sign in with Figma
      </Button>

      <p className="text-center text-[11px] leading-relaxed text-[var(--text-tertiary)]">
        Invite-only access. Sign in with your invited Figma account email.
      </p>
    </div>
  );
}
