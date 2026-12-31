import { cn } from "@/lib/utils";

export function BrandLogo({ className }: { className?: string }) {
  return (
    <div className={cn("inline-flex items-center gap-2.5 select-none", className)}>
      <span
        className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent)] text-white shadow-sm"
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none">
          <rect x="3" y="4" width="5" height="16" rx="1.5" fill="currentColor" opacity="0.95" />
          <rect x="10" y="4" width="5" height="11" rx="1.5" fill="currentColor" opacity="0.82" />
          <rect x="17" y="4" width="4" height="7" rx="1.5" fill="currentColor" opacity="0.68" />
        </svg>
      </span>
      <span className="text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">
        FolioBoard
      </span>
    </div>
  );
}
