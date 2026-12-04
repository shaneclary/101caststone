// The pictures the live view's 3D files are made of, drawn in the browser: the piece's own cut-out, a
// frame for a plain outline, the soft shadow that lies on the wall behind either, the size tag, and the
// buttons that hang beside the piece in an iPhone's camera view.
import type { Shape } from "@/lib/wall-preview";

const INK = "#2e2b28";
const PAPER = "#fbf9f6";

/** A plain outline, as a picture: a frame whose border keeps its thickness however far the middle is stretched. */
export const FRAME: Shape = { width: 256, height: 256, slice: { left: 28, right: 28, top: 28, bottom: 28 }, opening: null };
/** Inches to each of the frame picture's pixels: its 14-pixel border comes out about an inch and a quarter wide. */
export const FRAME_DETAIL = 0.09;
/** How far the shadow's picture reaches past the piece on every side, in the piece's own pixels. */
export const SHADOW_MARGIN = 48;

function blank(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

/** The cut-out at its own size, as something a PNG can be made from. */
export function cutoutPicture(image: HTMLImageElement): HTMLCanvasElement {
  const canvas = blank(image.naturalWidth, image.naturalHeight);
  canvas.getContext("2d")?.drawImage(image, 0, 0);
  return canvas;
}

export function framePicture(): HTMLCanvasElement {
  const canvas = blank(FRAME.width, FRAME.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillStyle = PAPER;
  ctx.fillRect(5, 5, 246, 246);
  ctx.fillStyle = INK;
  ctx.fillRect(9, 9, 238, 238);
  ctx.clearRect(14, 14, 228, 228);
  return canvas;
}

/**
 * The shadow a picture's shape throws on the wall behind it: its silhouette, blurred, with `margin`
 * pixels of room on every side. Drawn at half size (a blur holds no detail).
 */
export function shadowPicture(source: HTMLCanvasElement, margin: number): HTMLCanvasElement {
  const scale = 0.5;
  const canvas = blank((source.width + 2 * margin) * scale, (source.height + 2 * margin) * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  // Only the shadow lands on the canvas: the picture is drawn far off to the left and its shadow thrown back the same distance.
  const away = canvas.width * 2;
  ctx.shadowColor = "rgba(0, 0, 0, 0.5)";
  ctx.shadowBlur = margin * scale * 0.55;
  ctx.shadowOffsetX = away;
  ctx.drawImage(source, margin * scale - away, margin * scale, source.width * scale, source.height * scale);
  return canvas;
}

/** Dark words on a pale plate: the size tag, and (larger) the buttons. */
function plate(words: string, size: number, pad: number): HTMLCanvasElement {
  const font = `600 ${size}px Inter, system-ui, sans-serif`;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.font = font;
  canvas.width = Math.ceil(ctx.measureText(words).width + size * pad);
  canvas.height = size * 2;
  // Sizing a canvas clears its settings, so they are set after it.
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, canvas.width - 4, canvas.height - 4);
  ctx.font = font;
  ctx.fillStyle = INK;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(words, canvas.width / 2, canvas.height / 2 + size * 0.04);
  return canvas;
}

export const tagPicture = (words: string) => plate(words, 44, 1.6);

/** A button for the camera view, twice as wide as it is tall whatever its word. */
export function buttonPicture(words: string): HTMLCanvasElement {
  const canvas = blank(360, 180);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, 360, 180);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, 352, 172);
  ctx.font = "600 58px Inter, system-ui, sans-serif";
  ctx.fillStyle = INK;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(words, 180, 94, 320);
  return canvas;
}

export const pngOf = (canvas: HTMLCanvasElement) =>
  new Promise<Uint8Array>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("The picture could not be encoded."));
        return;
      }
      blob.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer)), reject);
    }, "image/png");
  });
