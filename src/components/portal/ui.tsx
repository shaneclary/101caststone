"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { statusLabel, type StatusOption } from "@/lib/portal";

// Form controls, as on the public inquiry form.
export const LABEL = "block text-small font-medium text-basalt";
export const CONTROL =
  "mt-2 block w-full rounded border-sienna bg-ivory-50 px-4 py-3 text-[16px] text-basalt focus:border-sienna-700 focus:ring-2 focus:ring-sienna-700 focus:ring-offset-2 focus:ring-offset-ivory-50";
export const CONTROL_INVALID = "border-[#9b2c2c] focus:border-[#9b2c2c] focus:ring-[#9b2c2c]";
export const HELP = "mt-1 text-caption text-clay";
export const ERROR_TEXT = "text-small text-[#9b2c2c]";

/** Loads data when the screen opens and again on reload(); keeps the last result on screen while reloading. */
export function useLoad<T>(load: () => Promise<T>) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const latest = useRef(load);
  latest.current = load;
  const run = useRef(0);

  const reload = useCallback(() => {
    const current = ++run.current;
    setState((previous) => ({ ...previous, error: undefined, loading: true }));
    latest.current().then(
      (data) => {
        if (current === run.current) setState({ data, loading: false });
      },
      (error: unknown) => {
        if (current === run.current) setState((previous) => ({ ...previous, loading: false, error: error instanceof Error ? error.message : String(error) }));
      },
    );
  }, []);

  useEffect(() => {
    reload();
    return () => {
      // A result arriving after the screen has closed is dropped.
      run.current += 1;
    };
  }, [reload]);

  return { ...state, reload };
}

const CHIP_TONES: Record<string, string> = {
  new: "border-sienna-700 bg-sienna-700 text-ivory-50",
  draft: "border-clay/50 bg-ivory-50 text-basalt",
  closed: "border-ecru bg-ecru text-clay",
  archived: "border-ecru bg-ecru text-clay",
  won: "border-basalt bg-basalt text-ivory-50",
  ready: "border-basalt bg-basalt text-ivory-50",
};

export function StatusChip({ options, value }: { options: StatusOption[]; value: string }) {
  return (
    <span className={`inline-flex h-6 shrink-0 items-center rounded-full border px-2.5 text-[11px] font-medium uppercase tracking-[0.08em] ${CHIP_TONES[value] ?? "border-clay/50 bg-ivory-50 text-basalt"}`}>
      {statusLabel(options, value)}
    </span>
  );
}

export function PageHeader({ eyebrow, title, children }: { eyebrow?: string; title: string; children?: React.ReactNode }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <p className="eyebrow mb-2">{eyebrow}</p>}
        <h1 className="text-balance text-[2rem] leading-[1.15] md:text-title">{title}</h1>
      </div>
      {children}
    </div>
  );
}

export function Failure({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="card flex flex-wrap items-center justify-between gap-4 p-5 hover:border-ecru">
      <p className={ERROR_TEXT}>We couldn’t load this. {message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="btn btn-secondary btn-sm">
          Try again
        </button>
      )}
    </div>
  );
}

export function Loading() {
  return (
    <p role="status" className="py-10 text-small text-clay">
      Loading…
    </p>
  );
}

const dateTime = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });
const relative = new Intl.RelativeTimeFormat("en-US", { numeric: "auto" });

export const formatWhen = (iso: string) => dateTime.format(new Date(iso));

/** "3 hours ago", "yesterday", then the plain date once it is more than a week old. */
export function timeAgo(iso: string, now = Date.now()): string {
  const seconds = Math.round((new Date(iso).getTime() - now) / 1000);
  const minutes = Math.round(seconds / 60);
  const hours = Math.round(minutes / 60);
  const days = Math.round(hours / 24);
  if (Math.abs(minutes) < 1) return "just now";
  if (Math.abs(minutes) < 60) return relative.format(minutes, "minute");
  if (Math.abs(hours) < 24) return relative.format(hours, "hour");
  if (Math.abs(days) <= 7) return relative.format(days, "day");
  return new Intl.DateTimeFormat("en-US", { dateStyle: "medium" }).format(new Date(iso));
}
