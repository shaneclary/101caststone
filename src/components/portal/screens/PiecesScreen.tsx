"use client";

import { useState } from "react";
import Link from "next/link";
import { PIECE_MEDIA_BUCKET } from "@/lib/backend";
import type { PieceWithMedia } from "@/lib/database.types";
import { PIECE_STATUSES, formatDimensions, mediaSummary } from "@/lib/portal";
import { usePortal } from "../PortalShell";
import { Failure, Loading, PageHeader, StatusChip, useLoad } from "../ui";

const THUMBNAIL_LINK_SECONDS = 60 * 60;

export default function PiecesScreen() {
  const { supabase } = usePortal();
  const [showArchived, setShowArchived] = useState(false);
  const { data, error, loading, reload } = useLoad(async () => {
    const { data: rows, error: failure } = await supabase
      .from("pieces")
      .select("*, piece_media(*)")
      .order("created_at", { ascending: false })
      .limit(1000)
      .overrideTypes<PieceWithMedia[], { merge: false }>();
    if (failure) throw new Error(failure.message);

    // One thumbnail per piece: its earliest video or photo that has one. Signed in a single request.
    const cover = new Map<string, string>();
    for (const piece of rows) {
      const first = [...piece.piece_media].sort((a, b) => a.created_at.localeCompare(b.created_at)).find((media) => media.thumb_path);
      if (first?.thumb_path) cover.set(piece.id, first.thumb_path);
    }
    const thumbnails = new Map<string, string>();
    if (cover.size > 0) {
      const signed = await supabase.storage.from(PIECE_MEDIA_BUCKET).createSignedUrls([...cover.values()], THUMBNAIL_LINK_SECONDS);
      for (const link of signed.data ?? []) if (link.path && link.signedUrl) thumbnails.set(link.path, link.signedUrl);
    }
    return rows.map((piece) => ({ piece, thumbnail: thumbnails.get(cover.get(piece.id) ?? "") }));
  });

  const archived = data?.filter(({ piece }) => piece.status === "archived").length ?? 0;
  const shown = data?.filter(({ piece }) => showArchived || piece.status !== "archived") ?? [];

  return (
    <>
      <PageHeader title="Pieces" />
      {error && <Failure message={error} onRetry={reload} />}
      {loading && !data && <Loading />}
      {data && (
        <>
          {archived > 0 && (
            <label className="mb-6 flex w-fit cursor-pointer items-center gap-3 text-small text-basalt">
              <input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} className="h-5 w-5 rounded border-sienna text-sienna-700 focus:ring-sienna-700" />
              Show archived ({archived})
            </label>
          )}
          {shown.length === 0 ? (
            <p className="border-y border-ecru py-6 text-small text-clay">
              {data.length === 0 ? (
                <>
                  No pieces yet.{" "}
                  <Link href="/portal/pieces/new" className="text-link underline decoration-nickel underline-offset-4">
                    Scan the first one
                  </Link>
                  .
                </>
              ) : (
                "Every piece is archived."
              )}
            </p>
          ) : (
            <ul className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
              {shown.map(({ piece, thumbnail }) => (
                <li key={piece.id}>
                  <Link href={`/portal/pieces/${piece.id}`} className="card flex h-full flex-col overflow-hidden no-underline">
                    <span className="relative block aspect-[4/3] bg-ecru">
                      {/* Signed link to a private thumbnail: next/image cannot fetch it. */}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {thumbnail && <img src={thumbnail} alt="" loading="lazy" className="h-full w-full object-cover" />}
                      <span className="absolute left-2 top-2">
                        <StatusChip options={PIECE_STATUSES} value={piece.status} />
                      </span>
                    </span>
                    <span className="flex flex-1 flex-col gap-1 p-3 sm:p-4">
                      <span className="font-display text-[1.25rem] leading-tight text-basalt">{piece.name}</span>
                      {piece.category && <span className="text-caption text-clay">{piece.category}</span>}
                      {formatDimensions(piece) && <span className="whitespace-nowrap text-caption text-clay">{formatDimensions(piece)}</span>}
                      <span className="mt-auto pt-1 text-caption text-clay">{mediaSummary(piece.piece_media)}</span>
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
