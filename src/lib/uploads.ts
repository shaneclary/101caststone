// File rules shared by the intake form (attachments), the staff portal (piece videos and photos) and
// their tests. Dependency-free so it runs under `node --test`. The size and type limits repeat the
// storage buckets' own limits (supabase/migrations): the browser refuses early, the bucket enforces.

export interface FileLike {
  name: string;
  size: number;
  type: string;
}

export type Check = { ok: true } | { ok: false; error: string };

const MB = 1024 * 1024;

export function formatBytes(bytes: number): string {
  if (bytes < MB) return `${bytes > 0 ? Math.max(1, Math.round(bytes / 1024)) : 0} KB`;
  const trim = (value: number) => value.toFixed(1).replace(/\.0$/, "");
  return bytes < 1024 * MB ? `${trim(bytes / MB)} MB` : `${trim(bytes / (1024 * MB))} GB`;
}

export function formatDuration(seconds: number): string {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

const extensionOf = (name: string) => /\.([a-z0-9]{1,5})$/i.exec(name)?.[1].toLowerCase() ?? "";

/** Lower-case ASCII letters, digits, dot, dash and underscore only: every storage service accepts that. */
export function safeFileName(name: string, fallbackExtension: string): string {
  const extension = extensionOf(name) || fallbackExtension;
  const stem = (extensionOf(name) ? name.slice(0, name.lastIndexOf(".")) : name)
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80 - extension.length - 1);
  return `${stem || "file"}.${extension}`;
}

// ------------------------------------------------------------------ intake attachments

export const ATTACHMENT_MAX_FILES = 6;
export const ATTACHMENT_MAX_BYTES = 15 * MB;

const ATTACHMENT_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "application/pdf": "pdf",
};
const ATTACHMENT_EXTENSIONS: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  pdf: "application/pdf",
};

/** For the file input's `accept`. */
export const ATTACHMENT_ACCEPT = Object.keys(ATTACHMENT_TYPES).join(",");

/** The type to store an attachment under; some phones hand over files with no type, so the name decides then. */
export function attachmentMimeType(file: FileLike): string | null {
  if (file.type in ATTACHMENT_TYPES) return file.type;
  return file.type === "" ? ATTACHMENT_EXTENSIONS[extensionOf(file.name)] ?? null : null;
}

export function checkAttachments(files: FileLike[]): Check {
  if (files.length > ATTACHMENT_MAX_FILES) return { ok: false, error: `Please attach up to ${ATTACHMENT_MAX_FILES} files.` };
  for (const file of files) {
    if (!attachmentMimeType(file)) return { ok: false, error: `“${file.name}” is not a photo or a PDF.` };
    if (file.size <= 0) return { ok: false, error: `“${file.name}” is empty.` };
    if (file.size > ATTACHMENT_MAX_BYTES) {
      return { ok: false, error: `“${file.name}” is ${formatBytes(file.size)}; the limit is ${formatBytes(ATTACHMENT_MAX_BYTES)} per file.` };
    }
  }
  return { ok: true };
}

/** Object name in the inquiry-files bucket: exactly one level inside the inquiry's folder (the bucket's rule). */
export function attachmentObjectName(uploadKey: string, index: number, file: FileLike): string {
  const mimeType = attachmentMimeType(file);
  const base = file.name.split(/[\\/]/).pop() ?? "";
  return `${uploadKey}/${index + 1}-${safeFileName(base, mimeType ? ATTACHMENT_TYPES[mimeType] : "bin")}`;
}

// ------------------------------------------------------------------ piece media (portal)

export type MediaKind = "video" | "photo";

export interface MediaType {
  kind: MediaKind;
  mimeType: string;
  extension: string;
}

const MEDIA_TYPES: MediaType[] = [
  { kind: "video", mimeType: "video/mp4", extension: "mp4" },
  { kind: "video", mimeType: "video/quicktime", extension: "mov" },
  { kind: "video", mimeType: "video/webm", extension: "webm" },
  { kind: "photo", mimeType: "image/jpeg", extension: "jpg" },
  { kind: "photo", mimeType: "image/png", extension: "png" },
  { kind: "photo", mimeType: "image/webp", extension: "webp" },
  { kind: "photo", mimeType: "image/heic", extension: "heic" },
  { kind: "photo", mimeType: "image/heif", extension: "heif" },
];
const MEDIA_EXTENSION_ALIASES: Record<string, string> = { jpeg: "jpg", m4v: "mp4" };

/** For the file inputs' `accept`. */
export const MEDIA_ACCEPT = "video/*,image/*";

export function classifyMedia(file: FileLike): MediaType | null {
  // A recorder reports its codecs too ("video/webm;codecs=vp9,opus"); the bucket stores the bare type.
  const bareType = file.type.split(";")[0].trim().toLowerCase();
  if (bareType) return MEDIA_TYPES.find((type) => type.mimeType === bareType) ?? null;
  const extension = extensionOf(file.name);
  return MEDIA_TYPES.find((type) => type.extension === (MEDIA_EXTENSION_ALIASES[extension] ?? extension)) ?? null;
}

export function checkMediaFile(file: FileLike, maxBytes: number): Check {
  const type = classifyMedia(file);
  if (!type) return { ok: false, error: `“${file.name}” is not a video or a photo.` };
  if (file.size <= 0) return { ok: false, error: `“${file.name}” is empty.` };
  if (file.size > maxBytes) {
    const limit = `“${file.name}” is ${formatBytes(file.size)}. The limit is ${formatBytes(maxBytes)} per file`;
    return { ok: false, error: type.kind === "video" ? `${limit}, so record it here in the portal or trim it first.` : `${limit}.` };
  }
  return { ok: true };
}

export function mediaObjectPaths(pieceId: string, mediaId: string, extension: string): { storagePath: string; thumbPath: string } {
  return { storagePath: `${pieceId}/${mediaId}.${extension}`, thumbPath: `${pieceId}/${mediaId}.thumb.jpg` };
}

// In-portal recording: a fixed bitrate makes the file size predictable, so a clip always fits the limit.
export const RECORDING_VIDEO_BITS_PER_SECOND = 5_000_000;
export const RECORDING_AUDIO_BITS_PER_SECOND = 64_000;
const RECORDING_HEADROOM = 0.9; // encoders overshoot their target a little
const RECORDING_MAX_SECONDS = 300;
const RECORDING_MIN_SECONDS = 10;

export function maxRecordingSeconds(maxBytes: number): number {
  const bitsPerSecond = RECORDING_VIDEO_BITS_PER_SECOND + RECORDING_AUDIO_BITS_PER_SECOND;
  const seconds = Math.floor((maxBytes * 8 * RECORDING_HEADROOM) / bitsPerSecond);
  return Math.min(RECORDING_MAX_SECONDS, Math.max(RECORDING_MIN_SECONDS, seconds));
}

// MP4 (H.264) plays everywhere, including iPhones; WebM is what older Chrome and Firefox can record.
const RECORDING_MIME_TYPES = [
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

/** `isSupported` is MediaRecorder.isTypeSupported; undefined means "let the browser choose". */
export function pickRecordingMimeType(isSupported: (mimeType: string) => boolean): string | undefined {
  return RECORDING_MIME_TYPES.find((mimeType) => isSupported(mimeType));
}

/**
 * Where resumable (TUS) uploads go. For a hosted project Supabase asks that large files use the direct
 * storage host, <project>.storage.supabase.co, rather than <project>.supabase.co.
 */
export function resumableUploadEndpoint(supabaseUrl: string): string {
  const origin = supabaseUrl.replace(/\/+$/, "").replace(/^(https:\/\/[a-z0-9]+)\.supabase\.co$/, "$1.storage.supabase.co");
  return `${origin}/storage/v1/upload/resumable`;
}

/** Files above this size are sent resumably, in chunks of exactly this size (Supabase's requirement). */
export const RESUMABLE_CHUNK_BYTES = 6 * MB;
