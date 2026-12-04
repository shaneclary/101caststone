"use client";

import Link from "next/link";
import { INQUIRY_STATUSES } from "@/lib/portal";
import { usePortal } from "../PortalShell";
import { Failure, Loading, PageHeader, StatusChip, timeAgo, useLoad } from "../ui";

export default function PortalHome() {
  const { supabase } = usePortal();
  const { data, error, loading, reload } = useLoad(async () => {
    const [inquiries, pieces] = await Promise.all([
      supabase.from("inquiries").select("*").order("created_at", { ascending: false }).limit(300),
      supabase.from("pieces").select("*").neq("status", "archived").limit(1000),
    ]);
    if (inquiries.error) throw new Error(inquiries.error.message);
    if (pieces.error) throw new Error(pieces.error.message);
    return { inquiries: inquiries.data, pieces: pieces.data };
  });

  const fresh = data?.inquiries.filter((inquiry) => inquiry.status === "new") ?? [];

  return (
    <>
      <PageHeader title="Workshop portal" />

      <section aria-labelledby="home-scan" className="card mb-8 p-6 hover:border-ecru sm:p-8">
        <h2 id="home-scan" className="text-heading">
          Scan a piece
        </h2>
        <p className="mt-2 max-w-prose text-small text-clay">
          Record a walk-around video or take photos with your phone, name the piece, and it is filed here.
        </p>
        <Link href="/portal/pieces/new" className="btn btn-primary mt-5 w-full sm:w-auto">
          Scan a piece
        </Link>
      </section>

      {error && <Failure message={error} onRetry={reload} />}
      {loading && !data && <Loading />}
      {data && (
        <div className="grid gap-8 lg:grid-cols-[3fr_2fr]">
          <section aria-labelledby="home-inquiries">
            <div className="mb-4 flex items-baseline justify-between gap-4">
              <h2 id="home-inquiries" className="text-heading">
                {fresh.length === 0 ? "No new inquiries" : `${fresh.length} new ${fresh.length === 1 ? "inquiry" : "inquiries"}`}
              </h2>
              <Link href="/portal/inquiries" className="text-small text-link">
                All inquiries <span aria-hidden="true">→</span>
              </Link>
            </div>
            <ul className="divide-y divide-ecru border-y border-ecru">
              {data.inquiries.slice(0, 5).map((inquiry) => (
                <li key={inquiry.id}>
                  <Link href={`/portal/inquiries/${inquiry.id}`} className="flex items-center justify-between gap-4 py-4 no-underline">
                    <span className="min-w-0">
                      <span className="block truncate text-body font-medium text-basalt">{inquiry.name}</span>
                      <span className="block truncate text-small text-clay">
                        {[inquiry.product || inquiry.project_type, timeAgo(inquiry.created_at)].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <StatusChip options={INQUIRY_STATUSES} value={inquiry.status} />
                  </Link>
                </li>
              ))}
              {data.inquiries.length === 0 && <li className="py-4 text-small text-clay">Inquiries from the website’s form will appear here.</li>}
            </ul>
          </section>

          <section aria-labelledby="home-pieces">
            <div className="mb-4 flex items-baseline justify-between gap-4">
              <h2 id="home-pieces" className="text-heading">
                {data.pieces.length} {data.pieces.length === 1 ? "piece" : "pieces"} on file
              </h2>
              <Link href="/portal/pieces" className="text-small text-link">
                All pieces <span aria-hidden="true">→</span>
              </Link>
            </div>
            <p className="border-y border-ecru py-4 text-small text-clay">
              {data.pieces.length === 0
                ? "Nothing scanned yet."
                : `${data.pieces.filter((piece) => piece.status === "draft").length} still marked as draft.`}
            </p>
          </section>
        </div>
      )}
    </>
  );
}
