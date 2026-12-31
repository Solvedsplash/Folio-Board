"use client";

import * as React from "react";
import { Dialog as RadixDialog } from "radix-ui";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

export const Dialog = RadixDialog.Root;
export const DialogTrigger = RadixDialog.Trigger;
export const DialogClose = RadixDialog.Close;

export function DialogContent({
  className,
  children,
  title,
  description,
  ...props
}: RadixDialog.DialogContentProps & {
  title: string;
  description?: string;
}) {
  return (
    <RadixDialog.Portal>
      <RadixDialog.Overlay className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=closed]:animate-out" />
      <RadixDialog.Content
        className={cn(
          "fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 shadow-[var(--shadow-popover)] focus:outline-none",
          className
        )}
        {...props}
      >
        <div className="flex items-start justify-between gap-3 mb-3">
          <div className="min-w-0">
            <RadixDialog.Title className="text-base font-semibold tracking-tight text-[var(--text-primary)]">
              {title}
            </RadixDialog.Title>
            {description ? (
              <RadixDialog.Description className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                {description}
              </RadixDialog.Description>
            ) : null}
          </div>
          <RadixDialog.Close
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-tertiary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
            aria-label="Close dialog"
          >
            <X className="h-4 w-4" />
          </RadixDialog.Close>
        </div>
        {children}
      </RadixDialog.Content>
    </RadixDialog.Portal>
  );
}

export function SheetContent({
  className,
  children,
  title,
  subtitle,
  ...props
}: RadixDialog.DialogContentProps & {
  title: string;
  subtitle?: string;
}) {
  return (
    <RadixDialog.Portal>
      <RadixDialog.Overlay className="fixed inset-0 z-50 bg-black/35 backdrop-blur-[1px]" />
      <RadixDialog.Content
        className={cn(
          "fixed inset-y-0 right-0 z-50 flex w-full max-w-lg flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-[var(--shadow-popover)] focus:outline-none",
          className
        )}
        {...props}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="min-w-0">
            <RadixDialog.Title className="truncate text-base font-semibold tracking-tight text-[var(--text-primary)]">
              {title}
            </RadixDialog.Title>
            {subtitle ? (
              <RadixDialog.Description className="mt-0.5 truncate text-xs text-[var(--text-secondary)]">
                {subtitle}
              </RadixDialog.Description>
            ) : (
              <RadixDialog.Description className="sr-only">
                Notes drawer for selected Figma item
              </RadixDialog.Description>
            )}
          </div>
          <RadixDialog.Close
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-tertiary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
            aria-label="Close panel"
          >
            <X className="h-4 w-4" />
          </RadixDialog.Close>
        </div>
        <div className="flex-1 overflow-y-auto board-scroll">{children}</div>
      </RadixDialog.Content>
    </RadixDialog.Portal>
  );
}
