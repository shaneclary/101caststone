// Paints the wall preview: the visitor's photo, the marked length, the piece and its sizes. The same
// function draws the screen and the picture that is saved or sent, so the two cannot differ.
import { slices, type Box, type Point, type Shape, type Sizing } from "@/lib/wall-preview";

export interface PlacedPiece {
  shape: Shape;
  /** The cut-out; null for a plain outline. */
  image: CanvasImageSource | null;
  sizing: Sizing;
  /** Where it sits on the photo, in photo pixels. */
  box: Box;
  /** e.g. "64 in" and "52 in": written along its top and side. */
  widthLabel: string;
  heightLabel: string;
}

export interface Scene {
  photo: CanvasImageSource;
  photoWidth: number;
  photoHeight: number;
  /** The marked length, shown while it is being set. */
  reference: { a: Point; b: Point; label: string } | null;
  piece: PlacedPiece | null;
}

const INK = "#2e2b28";
const PAPER = "#fbf9f6";
const ACCENT = "#8a4b2a";

function pill(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number) {
  ctx.font = `600 ${size}px Inter, system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const width = ctx.measureText(text).width + size * 1.1;
  const height = size * 1.7;
  ctx.fillStyle = PAPER;
  ctx.strokeStyle = INK;
  ctx.lineWidth = Math.max(1, size / 14);
  ctx.beginPath();
  // Rounded where the browser can (Safari before 16 cannot); square corners there, not a failed drawing.
  if (typeof ctx.roundRect === "function") ctx.roundRect(x - width / 2, y - height / 2, width, height, height / 2);
  else ctx.rect(x - width / 2, y - height / 2, width, height);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.fillText(text, x, y + size * 0.04);
}

/** A measured line with end ticks. */
function measure(ctx: CanvasRenderingContext2D, from: Point, to: Point, thickness: number, colour: string) {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const tick = thickness * 4;
  ctx.strokeStyle = colour;
  ctx.lineWidth = thickness;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  for (const end of [from, to]) {
    ctx.moveTo(end.x - Math.sin(angle) * tick, end.y + Math.cos(angle) * tick);
    ctx.lineTo(end.x + Math.sin(angle) * tick, end.y - Math.cos(angle) * tick);
  }
  ctx.stroke();
}

/**
 * Draws the scene at `scale` canvas pixels per photo pixel. `text` is the label size in canvas pixels.
 * `scratch` is a canvas to compose the piece on before its shadow is cast (reused between frames).
 */
export function drawScene(ctx: CanvasRenderingContext2D, scene: Scene, scale: number, text: number, scratch: HTMLCanvasElement) {
  const width = scene.photoWidth * scale;
  const height = scene.photoHeight * scale;
  ctx.save();
  ctx.clearRect(0, 0, width, height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(scene.photo, 0, 0, width, height);

  const placed = scene.piece;
  if (placed) {
    const box = { x: placed.box.x * scale, y: placed.box.y * scale, width: placed.box.width * scale, height: placed.box.height * scale };
    if (placed.image) {
      // Compose the nine parts off to the side first, so one soft shadow falls from the whole piece.
      const pad = Math.ceil(text * 2);
      scratch.width = Math.max(1, Math.ceil(box.width) + pad * 2);
      scratch.height = Math.max(1, Math.ceil(box.height) + pad * 2);
      const off = scratch.getContext("2d");
      if (off) {
        off.imageSmoothingQuality = "high";
        for (const part of slices(placed.shape, placed.sizing, { x: pad, y: pad, width: Math.round(box.width), height: Math.round(box.height) })) {
          off.drawImage(placed.image, part.sx, part.sy, part.sw, part.sh, part.dx, part.dy, part.dw, part.dh);
        }
        ctx.save();
        ctx.shadowColor = "rgba(30, 24, 18, 0.35)";
        ctx.shadowBlur = text * 0.9;
        ctx.shadowOffsetY = text * 0.25;
        ctx.drawImage(scratch, Math.round(box.x) - pad, Math.round(box.y) - pad);
        ctx.restore();
      }
    } else {
      ctx.fillStyle = "rgba(205, 191, 168, 0.55)";
      ctx.strokeStyle = INK;
      ctx.lineWidth = Math.max(1.5, text / 8);
      ctx.setLineDash([text * 0.6, text * 0.4]);
      ctx.beginPath();
      ctx.rect(box.x, box.y, box.width, box.height);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // Sizes: across the top, and down the left side. The top one stands clear of the handle that sits on the top edge.
    const line = Math.max(1.5, text / 9);
    const top = Math.max(box.y - text * 2.7, text * 1.2);
    const side = Math.max(box.x - text * 1.5, text * 1.2);
    measure(ctx, { x: box.x, y: top }, { x: box.x + box.width, y: top }, line, INK);
    measure(ctx, { x: side, y: box.y }, { x: side, y: box.y + box.height }, line, INK);
    pill(ctx, placed.widthLabel, box.x + box.width / 2, top, text);
    pill(ctx, placed.heightLabel, Math.max(side, ctx.measureText(placed.heightLabel).width / 2 + text), box.y + box.height / 2, text);
  }

  if (scene.reference) {
    const a = { x: scene.reference.a.x * scale, y: scene.reference.a.y * scale };
    const b = { x: scene.reference.b.x * scale, y: scene.reference.b.y * scale };
    measure(ctx, a, b, Math.max(3, text / 4.5), PAPER);
    measure(ctx, a, b, Math.max(1.5, text / 9), ACCENT);
    if (scene.reference.label) pill(ctx, scene.reference.label, (a.x + b.x) / 2, (a.y + b.y) / 2 - text * 1.6, text);
  }
  ctx.restore();
}

/**
 * The piece on its own, on a clear background, for the live view. A cut-out is drawn at its picture's own
 * sharpness (nothing is gained beyond that), the longest side capped; an outline at a fixed, ample size.
 */
export function renderPiece(shape: Shape, image: CanvasImageSource | null, sizing: Sizing, longest = 2048): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  const longer = Math.max(sizing.widthIn, sizing.heightIn);
  const perInch = image ? Math.min(1 / sizing.detail, longest / longer) : 1024 / longer;
  canvas.width = Math.max(1, Math.round(sizing.widthIn * perInch));
  canvas.height = Math.max(1, Math.round(sizing.heightIn * perInch));
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  if (image) {
    ctx.imageSmoothingQuality = "high";
    for (const part of slices(shape, sizing, { x: 0, y: 0, width: canvas.width, height: canvas.height })) {
      ctx.drawImage(image, part.sx, part.sy, part.sw, part.sh, part.dx, part.dy, part.dw, part.dh);
    }
  } else {
    // A solid frame the size of the piece, open in the middle, so it reads against any wall.
    const edge = Math.max(8, Math.round(Math.min(canvas.width, canvas.height) * 0.035));
    ctx.fillStyle = INK;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = PAPER;
    ctx.fillRect(edge * 0.3, edge * 0.3, canvas.width - edge * 0.6, canvas.height - edge * 0.6);
    ctx.fillStyle = INK;
    ctx.fillRect(edge * 0.7, edge * 0.7, canvas.width - edge * 1.4, canvas.height - edge * 1.4);
    ctx.clearRect(edge, edge, canvas.width - edge * 2, canvas.height - edge * 2);
  }
  return canvas;
}

/** A size tag for the live view: dark words on a pale plate. */
export function renderTag(words: string): HTMLCanvasElement {
  const size = 44;
  const font = `600 ${size}px Inter, system-ui, sans-serif`;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.font = font;
  canvas.width = Math.ceil(ctx.measureText(words).width + size * 1.6);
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

/** The picture to save or send: the scene at up to `maxWidth` pixels wide, with a caption strip under it. */
export function renderComposite(scene: Scene, caption: string, maxWidth = 1600): HTMLCanvasElement {
  const scale = Math.min(1, maxWidth / scene.photoWidth);
  const width = Math.round(scene.photoWidth * scale);
  const height = Math.round(scene.photoHeight * scale);
  const text = Math.max(14, Math.round(width / 52));
  const strip = Math.round(text * 3.2);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height + strip;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  drawScene(ctx, { ...scene, reference: null }, scale, text, document.createElement("canvas"));
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, height, width, strip);
  ctx.fillStyle = INK;
  ctx.font = `500 ${text}px Inter, system-ui, sans-serif`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  // Shrink a long caption to fit rather than cut it.
  const room = width - text * 2;
  const needed = ctx.measureText(caption).width;
  if (needed > room) ctx.font = `500 ${Math.floor((text * room) / needed)}px Inter, system-ui, sans-serif`;
  ctx.fillText(caption, text, height + strip / 2);
  return canvas;
}
