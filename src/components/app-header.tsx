"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Archive, KeyRound, LayoutGrid, LogOut, Settings, Shield } from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { ConnectTokenModal } from "@/components/connect-token-modal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import type { UserRole } from "@/types/database";

interface AppHeaderProps {
  userEmail: string;
  userRole: UserRole;
  displayName?: string | null;
}

export function AppHeader({ userEmail, userRole, displayName }: AppHeaderProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [tokenModalOpen, setTokenModalOpen] = useState(false);

  async function handleSignOut() {
    try {
      const supabase = createSupabaseBrowserClient();
      await supabase.auth.signOut();
    } finally {
      router.push("/login");
      router.refresh();
    }
  }

  const navItems = [
    { href: "/", label: "Teams", icon: LayoutGrid, show: true },
    { href: "/archived", label: "Archived", icon: Archive, show: true },
    { href: "/settings", label: "Settings", icon: Settings, show: true },
    {
      href: "/admin",
      label: "Admin",
      icon: Shield,
      show: userRole === "admin",
    },
  ].filter((item) => item.show);

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/90 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-[1920px] items-center justify-between gap-3 px-4 sm:px-5">
        <div className="flex items-center gap-4 min-w-0">
          <Link href="/" className="shrink-0 rounded-lg">
            <BrandLogo />
          </Link>

          <nav
            aria-label="Primary navigation"
            className="hidden sm:flex items-center gap-1"
          >
            {navItems.map((item) => {
              const active =
                item.href === "/"
                  ? pathname === "/" || pathname.startsWith("/teams/")
                  : pathname.startsWith(item.href);
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors",
                    active
                      ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          {userRole === "admin" ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setTokenModalOpen(true)}
              className="text-xs border-[var(--accent)]/35 text-[var(--accent-text)] bg-[var(--accent-soft)]/50 hover:bg-[var(--accent-soft)]"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Add Figma token</span>
              <span className="sm:hidden">Token</span>
            </Button>
          ) : null}
          <div className="hidden md:flex items-center gap-2 pr-1">
            <span className="max-w-[180px] truncate text-xs text-[var(--text-secondary)]">
              {displayName || userEmail}
            </span>
            <Badge variant={userRole === "admin" ? "accent" : "neutral"}>
              {userRole}
            </Badge>
          </div>
          <ThemeToggle />
          <Button
            variant="ghost"
            size="sm"
            onClick={handleSignOut}
            aria-label="Sign out"
            className="text-xs"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Sign out</span>
          </Button>
        </div>
      </div>

      {/* Mobile navigation strip */}
      <nav
        aria-label="Mobile navigation"
        className="flex sm:hidden items-center gap-1 overflow-x-auto border-t border-[var(--border-subtle)] px-3 py-1.5"
      >
        {navItems.map((item) => {
          const active =
            item.href === "/"
              ? pathname === "/"
              : pathname.startsWith(item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap",
                active
                  ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                  : "text-[var(--text-secondary)]"
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </Link>
          );
        })}
      </nav>
      {userRole === "admin" ? (
        <ConnectTokenModal
          open={tokenModalOpen}
          onOpenChange={setTokenModalOpen}
          onConnected={() => router.refresh()}
        />
      ) : null}
    </header>
  );
}
