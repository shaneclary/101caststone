import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MAX_FILES,
  attachmentObjectName,
  checkAttachments,
  checkMediaFile,
  classifyMedia,
  formatBytes,
  formatDuration,
  maxRecordingSeconds,
  mediaObjectPaths,
  pickRecordingMimeType,
  resumableUploadEndpoint,
  safeFileName,
} from "./uploads.ts";

const MB = 1024 * 1024;
const file = (name: string, type: string, size = 2 * MB) => ({ name, type, size });

test("formats sizes and durations the way a person reads them", () => {
  assert.equal(formatBytes(0), "0 KB");
  assert.equal(formatBytes(124), "1 KB");
  assert.equal(formatBytes(850 * 1024), "850 KB");
  assert.equal(formatBytes(14.24 * MB), "14.2 MB");
  assert.equal(formatBytes(50 * MB), "50 MB");
  assert.equal(formatBytes(1.5 * 1024 * MB), "1.5 GB");
  assert.equal(formatDuration(0), "0:00");
  assert.equal(formatDuration(9.6), "0:10");
  assert.equal(formatDuration(74), "1:14");
  assert.equal(formatDuration(600), "10:00");
});

test("turns any file name into one the storage service accepts", () => {
  assert.equal(safeFileName("IMG_0042.JPG", "jpg"), "img_0042.jpg");
  assert.equal(safeFileName("Küche & Kamin (final).jpeg", "jpg"), "k-che-kamin-final.jpeg");
  assert.equal(safeFileName("../../etc/passwd", "pdf"), "etc-passwd.pdf");
  assert.equal(safeFileName("照片.png", "png"), "file.png");
  assert.equal(safeFileName("", "jpg"), "file.jpg");
  assert.equal(safeFileName("no-extension", "pdf"), "no-extension.pdf");
  const long = safeFileName(`${"a".repeat(200)}.pdf`, "pdf");
  assert.ok(long.length <= 80 && long.endsWith(".pdf"), long);
});

test("intake attachments: photos and PDFs, a few of them, each a sensible size", () => {
  assert.deepEqual(checkAttachments([]), { ok: true });
  assert.deepEqual(checkAttachments([file("room.jpg", "image/jpeg"), file("plan.pdf", "application/pdf"), file("a.heic", "image/heic")]), { ok: true });
  // Some phones hand over a file with no type; the extension decides.
  assert.deepEqual(checkAttachments([file("room.JPG", "")]), { ok: true });

  const tooMany = checkAttachments(Array.from({ length: ATTACHMENT_MAX_FILES + 1 }, (_, i) => file(`p${i}.jpg`, "image/jpeg")));
  assert.equal(tooMany.ok, false);
  if (!tooMany.ok) assert.match(tooMany.error, /up to 6 files/);

  const wrongType = checkAttachments([file("plan.dwg", "application/acad")]);
  assert.equal(wrongType.ok, false);
  if (!wrongType.ok) assert.match(wrongType.error, /plan\.dwg.*photo or a PDF/);

  const video = checkAttachments([file("walkthrough.mp4", "video/mp4")]);
  assert.equal(video.ok, false);

  const tooBig = checkAttachments([file("huge.jpg", "image/jpeg", ATTACHMENT_MAX_BYTES + 1)]);
  assert.equal(tooBig.ok, false);
  if (!tooBig.ok) assert.match(tooBig.error, /huge\.jpg.*15 MB/);

  const empty = checkAttachments([file("empty.jpg", "image/jpeg", 0)]);
  assert.equal(empty.ok, false);
});

test("intake attachments are stored one level inside the inquiry's own folder", () => {
  const key = "0b1e7c2a-1111-4222-8333-444455556666";
  assert.equal(attachmentObjectName(key, 0, file("Living Room.JPG", "image/jpeg")), `${key}/1-living-room.jpg`);
  assert.equal(attachmentObjectName(key, 2, file("plan", "application/pdf")), `${key}/3-plan.pdf`);
  assert.equal(attachmentObjectName(key, 1, file("a/b/c.png", "image/png")).split("/").length, 2);
});

test("piece media: classifies videos and photos, by type or by extension", () => {
  assert.deepEqual(classifyMedia(file("clip.mp4", "video/mp4")), { kind: "video", mimeType: "video/mp4", extension: "mp4" });
  assert.deepEqual(classifyMedia(file("IMG_1.MOV", "video/quicktime")), { kind: "video", mimeType: "video/quicktime", extension: "mov" });
  assert.deepEqual(classifyMedia(file("rec.webm", "video/webm;codecs=vp9,opus")), { kind: "video", mimeType: "video/webm", extension: "webm" });
  assert.deepEqual(classifyMedia(file("photo.jpeg", "image/jpeg")), { kind: "photo", mimeType: "image/jpeg", extension: "jpg" });
  assert.deepEqual(classifyMedia(file("IMG_2.HEIC", "")), { kind: "photo", mimeType: "image/heic", extension: "heic" });
  assert.equal(classifyMedia(file("notes.pdf", "application/pdf")), null);
  assert.equal(classifyMedia(file("song.mp3", "audio/mpeg")), null);
  assert.equal(classifyMedia(file("mystery", "")), null);
});

test("piece media: explains a refusal in words Clark can act on", () => {
  assert.deepEqual(checkMediaFile(file("clip.mp4", "video/mp4", 40 * MB), 50 * MB), { ok: true });
  const big = checkMediaFile(file("clip.mov", "video/quicktime", 180 * MB), 50 * MB);
  assert.equal(big.ok, false);
  if (!big.ok) assert.equal(big.error, "“clip.mov” is 180 MB. The limit is 50 MB per file, so record it here in the portal or trim it first.");
  const bigPhoto = checkMediaFile(file("pano.jpg", "image/jpeg", 60 * MB), 50 * MB);
  assert.equal(bigPhoto.ok, false);
  if (!bigPhoto.ok) assert.equal(bigPhoto.error, "“pano.jpg” is 60 MB. The limit is 50 MB per file.");
  const wrong = checkMediaFile(file("notes.pdf", "application/pdf"), 50 * MB);
  assert.equal(wrong.ok, false);
  if (!wrong.ok) assert.equal(wrong.error, "“notes.pdf” is not a video or a photo.");
  assert.equal(checkMediaFile(file("empty.mp4", "video/mp4", 0), 50 * MB).ok, false);
});

test("piece media lives in the piece's own folder, with its thumbnail beside it", () => {
  assert.deepEqual(mediaObjectPaths("piece-1", "media-9", "mp4"), {
    storagePath: "piece-1/media-9.mp4",
    thumbPath: "piece-1/media-9.thumb.jpg",
  });
});

test("a recording is capped so it fits the upload limit with room to spare", () => {
  // 50 MB at 5 Mbps video + 64 kbps audio, keeping 10% back for encoder overshoot.
  assert.equal(maxRecordingSeconds(50 * MB), 74);
  // Never longer than five minutes, however generous the plan.
  assert.equal(maxRecordingSeconds(5000 * MB), 300);
  // A tiny limit still allows a usable clip rather than zero.
  assert.equal(maxRecordingSeconds(1 * MB), 10);
  const seconds = maxRecordingSeconds(50 * MB);
  assert.ok(seconds * (5_000_000 + 64_000) / 8 < 50 * MB * 0.91);
});

test("prefers MP4 for recording and falls back to WebM, or to the browser's default", () => {
  const all = () => true;
  assert.equal(pickRecordingMimeType(all), "video/mp4;codecs=avc1.42E01E,mp4a.40.2");
  const webmOnly = (type: string) => type.startsWith("video/webm");
  assert.equal(pickRecordingMimeType(webmOnly), "video/webm;codecs=vp9,opus");
  const plainMp4 = (type: string) => type === "video/mp4";
  assert.equal(pickRecordingMimeType(plainMp4), "video/mp4");
  assert.equal(pickRecordingMimeType(() => false), undefined);
});

test("large uploads go to the project's direct storage host, as Supabase asks", () => {
  assert.equal(
    resumableUploadEndpoint("https://abcdefghijklmnop.supabase.co"),
    "https://abcdefghijklmnop.storage.supabase.co/storage/v1/upload/resumable",
  );
  assert.equal(
    resumableUploadEndpoint("https://abcdefghijklmnop.supabase.co/"),
    "https://abcdefghijklmnop.storage.supabase.co/storage/v1/upload/resumable",
  );
  // Anything else (a local stack, a custom domain) is used as it is.
  assert.equal(resumableUploadEndpoint("http://127.0.0.1:54321"), "http://127.0.0.1:54321/storage/v1/upload/resumable");
  assert.equal(resumableUploadEndpoint("https://data.example.com"), "https://data.example.com/storage/v1/upload/resumable");
});
