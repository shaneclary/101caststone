"use client";

import { useState } from "react";
import Link from "next/link";
import { INQUIRY_STATUSES } from "@/lib/portal";
import { usePortal } from "../PortalShell";
import { Failure, Loading, PageHeader, StatusChip, timeAgo, useLoad } from "../ui";

export default function InquiriesScreen() {
  const { supabase } = usePortal();
  const [filter, setFilter] = useState("all");
  const { data, error, loading, reload } = useLoad(async () => {
    const { data: rows, error: failure } = await supabase.from("inquiries").select("*").order("created_at", { ascending: false }).limit(500);
    if (failure) throw new Error(failure.message);
    return rows;
  });

  const shown = data?.filter((inquiry) => filter === "all" || inquiry.status === filter) ?? [];
  const count = (status: string) => data?.filter((inquiry) => inquiry.status === status).length ?? 0;
  const chip =
    "inline-flex h-9 items-center rounded-full border border-clay/50 px-4 text-small text-basalt hover:border-basalt aria-pressed:border-basalt aria-pressed:bg-basalt aria-pressed:text-ivory-50";

  return (
    <>
      <PageHeader title="Inquiries" />
      {error && <Failure message={error} onRetry={reload} />}
      {loading && !data && <Loading />}
      {data && (
        <>
          <div role="group" aria-label="Show" className="mb-6 flex flex-wrap gap-2">
            <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")} className={chip}>
              All ({data.length})
            </button>
            {INQUIRY_STATUSES.map((status) => (
              <button key={status.value} type="button" aria-pressed={filter === status.value} onClick={() => setFilter(status.value)} className={chip}>
                {status.label} ({count(status.value)})
              </button>
            ))}
          </div>

          {shown.length === 0 ? (
            <p className="border-y border-ecru py-6 text-small text-clay">
              {data.length === 0 ? "Inquiries from the website’s form will appear here." : "Nothing with that status."}
            </p>
          ) : (
            <ul className="divide-y divide-ecru border-y border-ecru">
              {shown.map((inquiry) => (
                <li key={inquiry.id}>
                  <Link href={`/portal/inquiries/${inquiry.id}`} className="grid gap-x-6 gap-y-1 py-4 no-underline sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] sm:items-center">
                    <span className="min-w-0">
                      <span className="block truncate text-body font-medium text-basalt">{inquiry.name}</span>
                      <span className="block truncate text-small text-clay">{[inquiry.company, inquiry.location].filter(Boolean).join(" · ") || inquiry.role}</span>
                    </span>
                    <span className="min-w-0 truncate text-small text-clay">{[inquiry.project_type, inquiry.product].filter(Boolean).join(" · ") || inquiry.message}</span>
                    <span className="flex items-center gap-3 sm:justify-end">
                      <span className="text-caption text-clay">{timeAgo(inquiry.created_at)}</span>
                      <StatusChip options={INQUIRY_STATUSES} value={inquiry.status} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}
