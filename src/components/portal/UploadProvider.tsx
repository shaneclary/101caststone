"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import * as tus from "tus-js-client";
import { PIECE_MEDIA_BUCKET, backend } from "@/lib/backend";
import type { PortalClient } from "@/lib/supabase-browser";
import { RESUMABLE_CHUNK_BYTES, mediaObjectPaths, resumableUploadEndpoint } from "@/lib/uploads";
import { releaseCapturedMedia, type CapturedMedia } from "@/lib/media-client";
import { usePortal } from "./PortalShell";

export interface UploadJob {
  /** The media id: also the piece_media row's id. */
  id: string;
  pieceId: string;
  kind: "video" | "photo";
  bytesTotal: number;
  bytesSent: number;
  state: "waiting" | "uploading" | "done" | "failed";
  error?: string;
}

interface Uploads {
  jobs: UploadJob[];
  /** Queues captured media for a piece. Uploads run one at a time and survive moving between portal pages. */
  enqueue: (pieceId: string, media: CapturedMedia[]) => void;
  retry: (id: string) => void;
  dismiss: (id: string) => void;
}

const UploadContext = createContext<Uploads | null>(null);

export function useUploads() {
  const context = useContext(UploadContext);
  if (!context) throw new Error("useUploads must be used inside the portal");
  return context;
}

// "The resource already exists": a retry reached a step that had in fact finished.
const alreadyStored = (error: { message?: string; statusCode?: string } | null) =>
  error?.statusCode === "409" || /already exists|duplicate/i.test(error?.message ?? "");

function uploadResumable(supabase: PortalClient, objectName: string, file: File, onProgress: (sent: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const upload = new tus.Upload(file, {
      endpoint: resumableUploadEndpoint(backend!.url),
      retryDelays: [0, 3000, 5000, 10000, 20000],
      headers: { apikey: backend!.key, "x-upsert": "false" },
      // A long upload can outlive the hour a sign-in token lasts, so every request takes the current one.
      onBeforeRequest: async (request) => {
        const { data } = await supabase.auth.getSession();
        if (data.session) request.setHeader("authorization", `Bearer ${data.session.access_token}`);
      },
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      metadata: { bucketName: PIECE_MEDIA_BUCKET, objectName, contentType: file.type, cacheControl: "3600" },
      chunkSize: RESUMABLE_CHUNK_BYTES,
      onProgress: (sent) => onProgress(sent),
      onSuccess: () => resolve(),
      onError: async (error) => {
        // 409 after the library's own retries usually means an earlier attempt already finished this
        // file. Believe that only if the file is really there.
        const conflict = (error as tus.DetailedError).originalResponse?.getStatus() === 409;
        const stored = conflict && (await supabase.storage.from(PIECE_MEDIA_BUCKET).exists(objectName)).data === true;
        if (stored) resolve();
        else reject(error);
      },
    });
    // An earlier attempt at this same file (a retry after a dropped connection) carries on where it stopped.
    upload.findPreviousUploads().then((previous) => {
      if (previous.length > 0) upload.resumeFromPreviousUpload(previous[0]);
      upload.start();
    }, reject);
  });
}

async function storeMedia(supabase: PortalClient, pieceId: string, media: CapturedMedia, onProgress: (sent: number) => void) {
  const bucket = supabase.storage.from(PIECE_MEDIA_BUCKET);
  const { storagePath, thumbPath } = mediaObjectPaths(pieceId, media.id, media.type.extension);

  let storedThumbPath: string | null = null;
  if (media.thumbnail) {
    const { error } = await bucket.upload(thumbPath, media.thumbnail, { contentType: "image/jpeg", cacheControl: "3600" });
    // A missing thumbnail only costs a picture in the list; the video or photo itself still goes up.
    if (!error || alreadyStored(error)) storedThumbPath = thumbPath;
  }

  if (media.file.size > RESUMABLE_CHUNK_BYTES) {
    await uploadResumable(supabase, storagePath, media.file, onProgress);
  } else {
    const { error } = await bucket.upload(storagePath, media.file, { contentType: media.type.mimeType, cacheControl: "3600" });
    if (error && !alreadyStored(error)) throw new Error(error.message);
  }
  onProgress(media.file.size);

  const { error } = await supabase.from("piece_media").insert({
    id: media.id,
    piece_id: pieceId,
    kind: media.type.kind,
    storage_path: storagePath,
    thumb_path: storedThumbPath,
    mime_type: media.type.mimeType,
    size_bytes: media.file.size,
    duration_seconds: media.durationSeconds === null ? null : Math.round(media.durationSeconds * 100) / 100,
    width_px: media.width,
    height_px: media.height,
  });
  // 23505: the row is already there, again from a retry.
  if (error && error.code !== "23505") throw new Error(error.message);
}

function describeFailure(error: unknown): string {
  const status = (error as tus.DetailedError | null)?.originalResponse?.getStatus?.();
  if (status === 413) return "The file is larger than the storage plan allows.";
  if (typeof navigator !== "undefined" && !navigator.onLine) return "The connection dropped.";
  return "The upload did not finish.";
}

export function UploadProvider({ children }: { children: React.ReactNode }) {
  const { supabase } = usePortal();
  const [jobs, setJobs] = useState<UploadJob[]>([]);
  // The files themselves stay out of React state: they are large and never rendered.
  const media = useRef(new Map<string, CapturedMedia>());
  const running = useRef(false);

  const patch = useCallback((id: string, change: Partial<UploadJob>) => {
    setJobs((current) => current.map((job) => (job.id === id ? { ...job, ...change } : job)));
  }, []);

  // One upload at a time: a phone's uplink is the bottleneck, and each file then finishes sooner.
  useEffect(() => {
    if (running.current) return;
    const next = jobs.find((job) => job.state === "waiting");
    const item = next && media.current.get(next.id);
    if (!next || !item) return;
    running.current = true;
    patch(next.id, { state: "uploading", error: undefined });
    storeMedia(supabase, next.pieceId, item, (sent) => patch(next.id, { bytesSent: sent }))
      .then(
        () => {
          releaseCapturedMedia(item);
          media.current.delete(next.id);
          patch(next.id, { state: "done", bytesSent: next.bytesTotal });
        },
        (error) => patch(next.id, { state: "failed", error: describeFailure(error) }),
      )
      .finally(() => {
        running.current = false;
        // Wakes this effect for the next waiting job even when the last patch changed nothing else.
        setJobs((current) => [...current]);
      });
  }, [jobs, patch, supabase]);

  // Leaving the site mid-upload would lose the file: it only exists in this tab.
  const busy = jobs.some((job) => job.state === "waiting" || job.state === "uploading");
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  const value = useMemo<Uploads>(
    () => ({
      jobs,
      enqueue: (pieceId, items) => {
        for (const item of items) media.current.set(item.id, item);
        setJobs((current) => [
          ...current,
          ...items.map((item): UploadJob => ({ id: item.id, pieceId, kind: item.type.kind, bytesTotal: item.file.size, bytesSent: 0, state: "waiting" })),
        ]);
      },
      retry: (id) => patch(id, { state: "waiting", error: undefined }),
      dismiss: (id) => {
        const item = media.current.get(id);
        if (item) releaseCapturedMedia(item);
        media.current.delete(id);
        setJobs((current) => current.filter((job) => job.id !== id));
      },
    }),
    [jobs, patch],
  );

  return <UploadContext.Provider value={value}>{children}</UploadContext.Provider>;
}
