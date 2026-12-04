"use client";

import { useRef, useState, type ChangeEvent } from "react";
import dynamic from "next/dynamic";
import { MAX_MEDIA_BYTES } from "@/lib/backend";
import { prepareMedia, type CapturedMedia } from "@/lib/media-client";
import { MEDIA_ACCEPT, checkMediaFile, formatBytes, formatDuration, maxRecordingSeconds } from "@/lib/uploads";
import { canRecordInPage } from "./VideoRecorder";
import { ERROR_TEXT } from "./ui";

// The recorder is only fetched when someone opens it.
const VideoRecorder = dynamic(() => import("./VideoRecorder"), { ssr: false });

const ACTION = "btn h-14 w-full justify-start gap-3 px-5 text-[16px]";
const PICKER = `${ACTION} btn-secondary cursor-pointer focus-within:outline focus-within:outline-2 focus-within:outline-offset-[3px] focus-within:outline-clay`;

/**
 * The three ways to get a piece into the portal: record a walk-around here, take a photo with the
 * phone's camera, or pick videos and photos already on the phone. Hands back media ready to upload.
 */
export default function MediaCapture({ onCapture }: { onCapture: (media: CapturedMedia[]) => void }) {
  const [recording, setRecording] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const nativeVideo = useRef<HTMLInputElement>(null);

  async function accept(files: { blob: Blob; name: string; seconds?: number }[]) {
    setPreparing(true);
    const refused: string[] = [];
    const accepted: CapturedMedia[] = [];
    for (const { blob, name, seconds } of files) {
      const check = checkMediaFile({ name, type: blob.type, size: blob.size }, MAX_MEDIA_BYTES);
      if (!check.ok) {
        refused.push(check.error);
        continue;
      }
      const media = await prepareMedia(blob, name, seconds);
      if (media) accepted.push(media);
    }
    setProblems(refused);
    setPreparing(false);
    if (accepted.length > 0) onCapture(accepted);
  }

  function onFiles(event: ChangeEvent<HTMLInputElement>) {
    const chosen = Array.from(event.target.files ?? []);
    // Emptied so the same file can be chosen again.
    event.target.value = "";
    if (chosen.length > 0) void accept(chosen.map((file) => ({ blob: file, name: file.name })));
  }

  function recordVideo() {
    setProblems([]);
    // Browsers that cannot record in the page hand over to the phone's own camera app.
    if (canRecordInPage()) setRecording(true);
    else nativeVideo.current?.click();
  }

  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-3">
        <button type="button" onClick={recordVideo} className={`${ACTION} btn-primary`}>
          <svg className="h-6 w-6 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 10l4.55-2.28A1 1 0 0121 8.62v6.76a1 1 0 01-1.45.9L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
          </svg>
          Record a video
        </button>

        <label className={PICKER}>
          <svg className="h-6 w-6 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 9a2 2 0 012-2h1.6a2 2 0 001.66-.89l.8-1.22A2 2 0 0110.74 4h2.52a2 2 0 011.66.89l.8 1.22A2 2 0 0017.4 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
            <circle cx="12" cy="13" r="3.25" strokeWidth={1.5} />
          </svg>
          Take a photo
          <input type="file" accept="image/*" capture="environment" onChange={onFiles} className="sr-only" />
        </label>

        <label className={PICKER}>
          <svg className="h-6 w-6 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16l4.59-4.59a2 2 0 012.82 0L16 16m-2-2l1.59-1.59a2 2 0 012.82 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
          Choose from phone
          <input type="file" accept={MEDIA_ACCEPT} multiple onChange={onFiles} className="sr-only" />
        </label>
      </div>

      {/* Fallback for "Record a video" where in-page recording is unavailable: opens the phone's camera in video mode. */}
      <input ref={nativeVideo} type="file" accept="video/*" capture="environment" onChange={onFiles} tabIndex={-1} aria-hidden="true" className="hidden" />

      <p className="mt-3 text-caption text-clay">
        Videos recorded here run up to {formatDuration(maxRecordingSeconds(MAX_MEDIA_BYTES))}. Files from the phone can be up to {formatBytes(MAX_MEDIA_BYTES)} each.
      </p>
      {preparing && (
        <p role="status" className="mt-3 text-small text-clay">
          Preparing…
        </p>
      )}
      {problems.length > 0 && (
        <div role="alert" className="mt-3">
          <ul className={`space-y-1 ${ERROR_TEXT}`}>
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      )}

      {recording && (
        <VideoRecorder
          maxBytes={MAX_MEDIA_BYTES}
          onClose={() => setRecording(false)}
          onUsePhoneCamera={() => {
            setRecording(false);
            nativeVideo.current?.click();
          }}
          onUse={(clip, seconds) => {
            setRecording(false);
            void accept([{ blob: clip, name: "recording", seconds }]);
          }}
        />
      )}
    </div>
  );
}

/** A captured item waiting to be saved: its thumbnail, what it is, and a way to drop it. */
export function CapturedTile({ media, onRemove }: { media: CapturedMedia; onRemove?: () => void }) {
  const label = media.type.kind === "video" ? "Video" : "Photo";
  return (
    <li className="card flex items-center gap-4 p-3 hover:border-ecru">
      <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded bg-ecru">
        {/* A thumbnail made in the browser moments ago: a blob URL, so next/image has nothing to optimise. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {media.previewUrl && <img src={media.previewUrl} alt="" className="h-full w-full object-cover" />}
      </div>
      <div className="min-w-0 flex-1 text-small">
        <p className="font-medium text-basalt">{label}</p>
        <p className="text-clay">
          {media.durationSeconds !== null && `${formatDuration(media.durationSeconds)} · `}
          {formatBytes(media.file.size)}
        </p>
      </div>
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={`Remove this ${label.toLowerCase()}`} className="text-small text-link underline decoration-nickel underline-offset-4">
          Remove
        </button>
      )}
    </li>
  );
}
