"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  RECORDING_AUDIO_BITS_PER_SECOND,
  RECORDING_VIDEO_BITS_PER_SECOND,
  formatBytes,
  formatDuration,
  maxRecordingSeconds,
  pickRecordingMimeType,
} from "@/lib/uploads";

type Phase = "starting" | "ready" | "recording" | "review" | "blocked";

interface Clip {
  blob: Blob;
  url: string;
  seconds: number;
}

// Rear camera, 1080p. `ideal` lets a phone that cannot do it fall back instead of refusing.
const VIDEO_CONSTRAINTS: MediaTrackConstraints = {
  facingMode: { ideal: "environment" },
  width: { ideal: 1920 },
  height: { ideal: 1080 },
  frameRate: { ideal: 30 },
};

/** Whether this browser can record in the page at all; if not, the phone's own camera app is used instead. */
export const canRecordInPage = () =>
  typeof window !== "undefined" && typeof window.MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

/**
 * Full-screen camera for a walk-around video of a piece. The clip is recorded at a fixed bitrate and
 * stops by itself at the longest length that still fits `maxBytes`, so what comes out always uploads.
 */
export default function VideoRecorder({
  maxBytes,
  onUse,
  onClose,
  onUsePhoneCamera,
}: {
  maxBytes: number;
  onUse: (clip: Blob, seconds: number) => void;
  onClose: () => void;
  /** The way out when this recorder cannot get the camera: hand over to the phone's own camera app. */
  onUsePhoneCamera: () => void;
}) {
  const limit = maxRecordingSeconds(maxBytes);
  const [phase, setPhase] = useState<Phase>("starting");
  const [elapsed, setElapsed] = useState(0);
  const [clip, setClip] = useState<Clip | null>(null);
  const [problem, setProblem] = useState("");

  const live = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const startedAt = useRef(0);
  const wakeLock = useRef<{ release: () => Promise<void> } | null>(null);

  // Open the camera once; close it when the recorder goes away.
  useEffect(() => {
    let cancelled = false;
    const open = async () => {
      let opened: MediaStream;
      try {
        opened = await navigator.mediaDevices.getUserMedia({ video: VIDEO_CONSTRAINTS, audio: true });
      } catch {
        // A blocked microphone must not cost the video: a silent clip still shows the piece.
        try {
          opened = await navigator.mediaDevices.getUserMedia({ video: VIDEO_CONSTRAINTS, audio: false });
        } catch {
          if (!cancelled) {
            setProblem("The camera is blocked or busy. Allow camera access for this site in your browser’s settings, or use your phone’s own camera.");
            setPhase("blocked");
          }
          return;
        }
      }
      if (cancelled) {
        opened.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = opened;
      setPhase("ready");
    };
    void open();
    return () => {
      cancelled = true;
      if (recorder.current?.state === "recording") {
        // Closing mid-recording discards the clip; nothing should be assembled from it.
        recorder.current.onstop = null;
        recorder.current.stop();
      }
      stream.current?.getTracks().forEach((track) => track.stop());
      void wakeLock.current?.release().catch(() => {});
    };
  }, []);

  // Shows the camera in the live view once both exist (the dialog mounts its content a beat after this component).
  useEffect(() => {
    if (phase !== "starting" && live.current && stream.current && live.current.srcObject !== stream.current) {
      live.current.srcObject = stream.current;
    }
  }, [phase]);

  const stop = useCallback(() => {
    if (recorder.current?.state === "recording") recorder.current.stop();
  }, []);

  function start() {
    if (!stream.current || phase !== "ready") return;
    const mimeType = pickRecordingMimeType((type) => MediaRecorder.isTypeSupported(type));
    let created: MediaRecorder;
    try {
      created = new MediaRecorder(stream.current, {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: RECORDING_VIDEO_BITS_PER_SECOND,
        audioBitsPerSecond: RECORDING_AUDIO_BITS_PER_SECOND,
      });
    } catch {
      setProblem("This browser cannot record video here. Use your phone’s own camera.");
      setPhase("blocked");
      return;
    }
    const chunks: Blob[] = [];
    created.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    created.onstop = () => {
      const seconds = (performance.now() - startedAt.current) / 1000;
      const blob = new Blob(chunks, { type: created.mimeType || mimeType || "video/webm" });
      void wakeLock.current?.release().catch(() => {});
      wakeLock.current = null;
      if (blob.size === 0) {
        setProblem("Nothing was recorded. Please try again.");
        setPhase("ready");
        return;
      }
      setProblem(blob.size > maxBytes ? `That clip came out at ${formatBytes(blob.size)}, over the ${formatBytes(maxBytes)} limit. Please record a shorter one.` : "");
      setClip({ blob, url: URL.createObjectURL(blob), seconds });
      setPhase("review");
    };
    recorder.current = created;
    startedAt.current = performance.now();
    setElapsed(0);
    setProblem("");
    // A chunk every second, so a clip survives even if the tab is interrupted mid-recording.
    created.start(1000);
    setPhase("recording");
    // Keeps the screen awake while walking around the piece (not available in every browser).
    const lock = (navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    lock?.request("screen").then(
      (held) => {
        wakeLock.current = held;
      },
      () => {},
    );
  }

  // The clock, the automatic stop at the limit, and a stop if the page is put in the background.
  useEffect(() => {
    if (phase !== "recording") return;
    const tick = setInterval(() => {
      const seconds = (performance.now() - startedAt.current) / 1000;
      setElapsed(seconds);
      if (seconds >= limit) stop();
    }, 200);
    const onHidden = () => {
      if (document.hidden) stop();
    };
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      clearInterval(tick);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, [phase, limit, stop]);

  function retake() {
    if (clip) URL.revokeObjectURL(clip.url);
    setClip(null);
    setProblem("");
    setPhase("ready");
  }

  function use() {
    if (!clip || clip.blob.size > maxBytes) return;
    URL.revokeObjectURL(clip.url);
    onUse(clip.blob, clip.seconds);
  }

  const reviewing = phase === "review" && clip;
  const BUTTON_ON_DARK = "btn border border-ivory/50 text-ivory-50 hover:bg-ivory-50 hover:text-basalt";

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        {/* Radix keeps keyboard focus inside and closes on Escape. */}
        <Dialog.Content aria-describedby={undefined} className="fixed inset-0 z-[60] flex flex-col bg-black text-ivory-50 focus:outline-none">
          <Dialog.Title className="sr-only">Record a video</Dialog.Title>
          <div className="flex items-center justify-between gap-4 px-5 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))]">
            <Dialog.Close className="text-small text-ivory-50 underline decoration-ivory/50 underline-offset-4">Cancel</Dialog.Close>
            <p className="font-mono text-small tabular-nums" aria-hidden={phase !== "recording" && !reviewing}>
              {phase === "recording" && <span className="mr-2 inline-block h-2.5 w-2.5 rounded-full bg-[#e5484d]" aria-hidden="true" />}
              {reviewing ? formatDuration(clip.seconds) : `${formatDuration(elapsed)} / ${formatDuration(limit)}`}
            </p>
          </div>

          <div className="relative min-h-0 flex-1">
            {/* The live view stays mounted (hidden during review) so "Retake" needs no second camera prompt. */}
            <video ref={live} autoPlay muted playsInline className={`h-full w-full object-contain ${reviewing ? "hidden" : ""}`} />
            {reviewing && <video src={clip.url} controls playsInline className="h-full w-full object-contain" aria-label="The clip you just recorded" />}
            {phase === "starting" && (
              <p role="status" className="absolute inset-0 flex items-center justify-center text-small text-ivory/80">
                Starting the camera…
              </p>
            )}
          </div>

          <div className="px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-4">
            <p role="status" className="mx-auto mb-4 min-h-[2.75rem] max-w-md text-center text-small text-ivory/90">
              {problem ||
                (phase === "ready" && `Walk slowly around the piece and keep it in frame. Up to ${formatDuration(limit)}; you can describe it out loud as you go.`) ||
                (phase === "recording" && "Recording. Tap the square to stop.") ||
                (reviewing && "Play it back. Keep it, or record it again.") ||
                ""}
            </p>
            <div className="flex items-center justify-center gap-4">
              {phase === "ready" && (
                <button type="button" onClick={start} aria-label="Start recording" className="flex h-[72px] w-[72px] items-center justify-center rounded-full border-4 border-ivory-50">
                  <span className="h-14 w-14 rounded-full bg-[#e5484d]" aria-hidden="true" />
                </button>
              )}
              {phase === "recording" && (
                <button type="button" onClick={stop} aria-label="Stop recording" className="flex h-[72px] w-[72px] items-center justify-center rounded-full border-4 border-ivory-50">
                  <span className="h-7 w-7 rounded-[4px] bg-[#e5484d]" aria-hidden="true" />
                </button>
              )}
              {reviewing && (
                <>
                  <button type="button" onClick={retake} className={BUTTON_ON_DARK}>
                    Retake
                  </button>
                  <button
                    type="button"
                    onClick={use}
                    aria-disabled={clip.blob.size > maxBytes || undefined}
                    className="btn bg-ivory-50 text-basalt hover:bg-ivory-200 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                  >
                    Use this video
                  </button>
                </>
              )}
              {phase === "blocked" && (
                <>
                  <Dialog.Close className={BUTTON_ON_DARK}>Close</Dialog.Close>
                  <button type="button" onClick={onUsePhoneCamera} className="btn bg-ivory-50 text-basalt hover:bg-ivory-200">
                    Use the phone’s camera
                  </button>
                </>
              )}
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
