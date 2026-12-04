"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { PIECE_MEDIA_BUCKET } from "@/lib/backend";
import type { PieceMediaRow, PieceWithMedia } from "@/lib/database.types";
import { PIECE_STATUSES, pieceFormFrom, readPieceForm, type PieceFormErrors, type PieceFormValues } from "@/lib/portal";
import { formatBytes, formatDuration } from "@/lib/uploads";
import MediaCapture from "../MediaCapture";
import PieceForm from "../PieceForm";
import { usePortal } from "../PortalShell";
import { useUploads, type UploadJob } from "../UploadProvider";
import { CONTROL, ERROR_TEXT, Failure, LABEL, Loading, PageHeader, formatWhen, useLoad } from "../ui";

const MEDIA_LINK_SECONDS = 60 * 60;

function UploadRow({ job, onRetry, onDismiss }: { job: UploadJob; onRetry: () => void; onDismiss: () => void }) {
  const percent = job.bytesTotal > 0 ? Math.min(100, Math.round((job.bytesSent / job.bytesTotal) * 100)) : 0;
  const what = job.kind === "video" ? "Video" : "Photo";
  return (
    <li className="card p-4 hover:border-ecru">
      <div className="flex items-baseline justify-between gap-4 text-small">
        <span className="font-medium text-basalt">
          {what} · {formatBytes(job.bytesTotal)}
        </span>
        <span className={job.state === "failed" ? ERROR_TEXT : "text-clay"}>
          {job.state === "waiting" && "Waiting…"}
          {job.state === "uploading" && `Uploading ${percent}%`}
          {job.state === "done" && "Uploaded"}
          {job.state === "failed" && "Not uploaded"}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={`${what} upload`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="mt-3 h-1.5 overflow-hidden rounded-full bg-ecru"
      >
        <div className={`h-full ${job.state === "failed" ? "bg-[#9b2c2c]" : "bg-sienna-700"}`} style={{ width: `${percent}%` }} />
      </div>
      {job.state === "failed" && (
        <div className="mt-3 flex flex-wrap items-center gap-4 text-small">
          <span className="text-basalt">{job.error} The file is still on this page.</span>
          <button type="button" onClick={onRetry} className="btn btn-primary btn-sm">
            Try again
          </button>
          <button type="button" onClick={onDismiss} className="text-link underline decoration-nickel underline-offset-4">
            Discard it
          </button>
        </div>
      )}
    </li>
  );
}

function MediaItem({
  media,
  pieceName,
  links,
  onRemoved,
}: {
  media: PieceMediaRow;
  pieceName: string;
  links: Map<string, string>;
  onRemoved: () => void;
}) {
  const { supabase } = usePortal();
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState("");
  const url = links.get(media.storage_path);
  const thumbnail = media.thumb_path ? links.get(media.thumb_path) : undefined;
  const isVideo = media.kind === "video";

  async function remove() {
    setProblem("");
    // The row goes first: a leftover file is invisible, a row without its file would show a broken player.
    const { error } = await supabase.from("piece_media").delete().eq("id", media.id);
    if (error) {
      setProblem(`Not removed. ${error.message}`);
      return;
    }
    await supabase.storage.from(PIECE_MEDIA_BUCKET).remove([media.storage_path, ...(media.thumb_path ? [media.thumb_path] : [])]);
    onRemoved();
  }

  return (
    <li className="card overflow-hidden hover:border-ecru">
      <div className="bg-black">
        {isVideo ? (
          // Nothing is fetched until play is pressed when a thumbnail can stand in for the first frame.
          <video
            controls
            playsInline
            preload={thumbnail ? "none" : "metadata"}
            poster={thumbnail}
            src={url}
            aria-label={`Video of ${pieceName}`}
            className="aspect-video w-full"
          />
        ) : (
          <a href={url} target="_blank" rel="noopener noreferrer" className="block">
            {/* Signed link to a private file: next/image cannot fetch it. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={thumbnail ?? url} alt={`Photo of ${pieceName} (opens full size in a new tab)`} loading="lazy" className="aspect-video w-full object-contain" />
          </a>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 p-3 text-caption text-clay">
        <span>
          {isVideo ? "Video" : "Photo"}
          {media.duration_seconds !== null && ` · ${formatDuration(media.duration_seconds)}`} · {formatBytes(media.size_bytes)} · {formatWhen(media.created_at)}
        </span>
        {confirming ? (
          <span className="flex items-center gap-4">
            <span className="text-basalt">Remove for good?</span>
            <button type="button" onClick={() => void remove()} className="font-medium text-[#9b2c2c] underline underline-offset-4">
              Yes, remove
            </button>
            <button type="button" onClick={() => setConfirming(false)} className="text-link underline decoration-nickel underline-offset-4">
              Keep
            </button>
          </span>
        ) : (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            aria-label={`Remove this ${isVideo ? "video" : "photo"}`}
            className="text-link underline decoration-nickel underline-offset-4"
          >
            Remove
          </button>
        )}
      </div>
      {problem && (
        <p role="alert" className={`px-3 pb-3 ${ERROR_TEXT}`}>
          {problem}
        </p>
      )}
    </li>
  );
}

export default function PieceScreen({ id }: { id: string }) {
  const { supabase } = usePortal();
  const uploads = useUploads();
  const { data, error, loading, reload } = useLoad(async () => {
    const { data: piece, error: failure } = await supabase
      .from("pieces")
      .select("*, piece_media(*)")
      .eq("id", id)
      .maybeSingle()
      .overrideTypes<PieceWithMedia, { merge: false }>();
    if (failure) throw new Error(failure.message);
    if (!piece) return null;

    const media = [...piece.piece_media].sort((a, b) => a.created_at.localeCompare(b.created_at));
    const paths = media.flatMap((item) => [item.storage_path, ...(item.thumb_path ? [item.thumb_path] : [])]);
    const links = new Map<string, string>();
    if (paths.length > 0) {
      const signed = await supabase.storage.from(PIECE_MEDIA_BUCKET).createSignedUrls(paths, MEDIA_LINK_SECONDS);
      for (const link of signed.data ?? []) if (link.path && link.signedUrl) links.set(link.path, link.signedUrl);
    }
    return { piece, media, links };
  });

  // Each upload that finishes for this piece brings its video or photo onto the page.
  const jobs = uploads.jobs.filter((job) => job.pieceId === id);
  const finished = jobs.filter((job) => job.state === "done").length;
  const seenFinished = useRef(finished);
  useEffect(() => {
    if (finished === seenFinished.current) return;
    seenFinished.current = finished;
    reload();
  }, [finished, reload]);

  const loaded = data?.piece;
  const [values, setValues] = useState<PieceFormValues | null>(null);
  const [errors, setErrors] = useState<PieceFormErrors>({});
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState("");
  const [problem, setProblem] = useState("");
  const loadedId = loaded?.id;
  useEffect(() => {
    // Filled once per piece, so a reload after an upload does not wipe what is being typed.
    if (loaded) {
      setValues(pieceFormFrom(loaded));
      setStatus(loaded.status);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadedId]);

  async function changeStatus(next: string) {
    const previous = status;
    setStatus(next);
    setSaved("");
    setProblem("");
    const { error: failure } = await supabase.from("pieces").update({ status: next }).eq("id", id);
    if (failure) {
      setStatus(previous);
      setProblem(`The status was not saved. ${failure.message}`);
    } else setSaved("Status saved.");
  }

  async function saveDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !values) return;
    const outcome = readPieceForm(values);
    if (!outcome.ok) {
      setErrors(outcome.errors);
      document.getElementById(`piece-${Object.keys(outcome.errors)[0]}`)?.focus();
      return;
    }
    setErrors({});
    setSaved("");
    setProblem("");
    setSaving(true);
    const { error: failure } = await supabase.from("pieces").update(outcome.details).eq("id", id);
    setSaving(false);
    if (failure) setProblem(`The details were not saved. ${failure.message}`);
    else {
      setSaved("Details saved.");
      reload();
    }
  }

  if (error && !data) return <Failure message={error} onRetry={reload} />;
  if (loading && data === undefined) return <Loading />;
  if (!data || !loaded) {
    return (
      <>
        <PageHeader title="Piece not found" />
        <Link href="/portal/pieces" className="text-link">
          Back to pieces
        </Link>
      </>
    );
  }

  // A finished upload keeps its row until the reload has brought its video or photo onto the page,
  // so nothing appears to vanish in between.
  const pending = jobs.filter((job) => job.state !== "done" || !data.media.some((media) => media.id === job.id));

  return (
    <>
      <p className="mb-4 text-small">
        <Link href="/portal/pieces" className="text-link">
          <span aria-hidden="true">←</span> Pieces
        </Link>
      </p>
      <PageHeader eyebrow={`Added ${formatWhen(loaded.created_at)}`} title={loaded.name}>
        <div className="w-full sm:w-48">
          <label htmlFor="piece-status" className={LABEL}>
            Status
          </label>
          <select id="piece-status" value={status} onChange={(event) => void changeStatus(event.target.value)} className={`${CONTROL} pr-10`}>
            {PIECE_STATUSES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </PageHeader>

      <p role="status" className="mb-2 min-h-[1.25rem] text-caption text-clay">
        {saved}
      </p>
      {problem && (
        <p role="alert" className={`mb-4 ${ERROR_TEXT}`}>
          {problem}
        </p>
      )}

      {pending.length > 0 && (
        <section aria-labelledby="piece-uploads" className="mb-10">
          <h2 id="piece-uploads" className="mb-4 text-heading">
            Uploading
          </h2>
          <p className="mb-4 text-small text-clay">Keep this tab open until these finish. You can move around the portal meanwhile.</p>
          <ul className="grid gap-3 md:grid-cols-2">
            {pending.map((job) => (
              <UploadRow key={job.id} job={job} onRetry={() => uploads.retry(job.id)} onDismiss={() => uploads.dismiss(job.id)} />
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="piece-media" className="mb-10">
        <h2 id="piece-media" className="mb-4 text-heading">
          Video and photos
        </h2>
        {data.media.length === 0 && pending.length === 0 && <p className="mb-5 text-small text-clay">Nothing yet. Add a video or photos below.</p>}
        {data.media.length > 0 && (
          <ul className="mb-6 grid gap-4 md:grid-cols-2">
            {data.media.map((media) => (
              <MediaItem key={media.id} media={media} pieceName={loaded.name} links={data.links} onRemoved={reload} />
            ))}
          </ul>
        )}
        <MediaCapture onCapture={(media) => uploads.enqueue(id, media)} />
      </section>

      {values && (
        <form onSubmit={saveDetails} noValidate className="max-w-3xl">
          <h2 className="mb-4 text-heading">Details</h2>
          <PieceForm values={values} errors={errors} onChange={setValues} />
          <button type="submit" aria-disabled={saving || undefined} className="btn btn-primary mt-6 w-full aria-disabled:cursor-wait sm:w-auto">
            {saving ? "Saving…" : "Save details"}
          </button>
        </form>
      )}
    </>
  );
}
