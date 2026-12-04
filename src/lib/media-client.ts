// Browser-side handling of a captured video or photo before it is uploaded from the portal:
// a small JPEG thumbnail (so lists never load whole videos), the pixel size and the duration.

import { classifyMedia, type MediaType } from "@/lib/uploads";

export interface CapturedMedia {
  /** Also the id of the piece_media row and the object's file name. */
  id: string;
  file: File;
  type: MediaType;
  thumbnail: Blob | null;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  /** Object URL of the thumbnail, for the tile shown before upload. Revoke with releaseCapturedMedia. */
  previewUrl: string | null;
}

const THUMBNAIL_EDGE = 640;
const INSPECT_TIMEOUT_MS = 5000;

function drawThumbnail(source: CanvasImageSource, width: number, height: number): Promise<Blob | null> {
  const scale = Math.min(1, THUMBNAIL_EDGE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (!context) return Promise.resolve(null);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
}

async function inspectPhoto(blob: Blob) {
  // Honours the EXIF rotation, so a portrait phone photo gets a portrait thumbnail. Older Safari
  // rejects the option (and rotates by default), hence the plain second attempt.
  const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" }).catch(() => createImageBitmap(blob));
  try {
    return { thumbnail: await drawThumbnail(bitmap, bitmap.width, bitmap.height), width: bitmap.width, height: bitmap.height, durationSeconds: null };
  } finally {
    bitmap.close();
  }
}

type VideoDetails = { thumbnail: Blob | null; width: number; height: number; durationSeconds: number | null };

function inspectVideo(blob: Blob): Promise<VideoDetails> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const video = document.createElement("video");
    // What is known so far: the size and length arrive with the metadata, the frame only later (or never).
    let known: VideoDetails | null = null;
    let settled = false;
    const finish = (thumbnail: Blob | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.pause();
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
      if (known) resolve({ ...known, thumbnail });
      else reject(new Error("the browser cannot read this video"));
    };
    const timer = setTimeout(() => finish(null), INSPECT_TIMEOUT_MS);
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.onerror = () => finish(null);
    video.onloadedmetadata = () => {
      const durationSeconds = Number.isFinite(video.duration) ? video.duration : null;
      known = { thumbnail: null, width: video.videoWidth, height: video.videoHeight, durationSeconds };
      // Half a second in skips a black first frame. iPhones decode a frame only once playback has
      // started, which a muted inline video may do without a tap; elsewhere the seek alone is enough.
      const seek = () => {
        video.currentTime = durationSeconds === null ? 0.1 : Math.min(0.5, durationSeconds / 2);
      };
      video.play().then(
        () => {
          video.pause();
          seek();
        },
        () => seek(),
      );
    };
    video.onseeked = () => {
      if (!known || known.width === 0 || known.height === 0) return finish(null);
      drawThumbnail(video, known.width, known.height).then(finish, () => finish(null));
    };
    video.src = url;
  });
}

/**
 * Prepares one captured or chosen file for upload. A recording made in the portal passes its own length,
 * because browsers do not write a duration into the files MediaRecorder produces.
 * Returns null when the file is not a video or photo the portal accepts.
 */
export async function prepareMedia(blob: Blob, name: string, recordedSeconds?: number): Promise<CapturedMedia | null> {
  const type = classifyMedia({ name, type: blob.type, size: blob.size });
  if (!type) return null;
  const id = crypto.randomUUID();
  // A named File (rather than the bare blob) gives each upload its own resume fingerprint.
  const file = new File([blob], `${id}.${type.extension}`, { type: type.mimeType, lastModified: Date.now() });

  // A file the browser cannot decode (HEIC in Chrome, an unusual codec) is still worth keeping: it
  // uploads without a thumbnail.
  const details = await (type.kind === "photo" ? inspectPhoto(blob) : inspectVideo(blob)).catch(() => null);
  return {
    id,
    file,
    type,
    thumbnail: details?.thumbnail ?? null,
    width: details?.width || null,
    height: details?.height || null,
    durationSeconds: recordedSeconds ?? details?.durationSeconds ?? null,
    previewUrl: details?.thumbnail ? URL.createObjectURL(details.thumbnail) : null,
  };
}

export function releaseCapturedMedia(media: CapturedMedia) {
  if (media.previewUrl) URL.revokeObjectURL(media.previewUrl);
}
