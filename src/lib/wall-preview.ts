// The arithmetic behind "See it on your wall": scale from a known length marked on a photo, sizing a
// piece in inches, stretching it the way the shop would build it wider or taller, and drawing it.
// No dependencies, so it runs under `node --test` (wall-preview.test.ts) as well as in the browser.

export interface Point {
  x: number;
  y: number;
}

/** A piece's picture, in its own pixels: which bands keep their size when it is stretched, and where its opening is. */
export interface Shape {
  width: number;
  height: number;
  /** Fixed bands, measured in from each edge: legs and shelf ends (left, right), header (top), feet (bottom). What lies between stretches. */
  slice: { left: number; right: number; top: number; bottom: number };
  /** The hole a firebox shows through; null for a piece without one. */
  opening: { x: number; y: number; width: number; height: number } | null;
}

/** How a piece is sized on the wall. */
export interface Sizing {
  /** Inches per picture pixel in the parts that do not stretch. */
  detail: number;
  widthIn: number;
  heightIn: number;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One drawImage call: a source rectangle in the picture and where it goes. */
export interface SliceDraw {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

/** A marked length shorter than this many pixels is too coarse to set a scale from. */
export const MIN_REFERENCE_PX = 24;
const SMALLEST_IN = 4;
const WIDEST_IN = 480;
const TALLEST_IN = 240;
/** How far two fingertip-placed endpoints are typically off, together, in screen pixels. */
const MARKING_ERROR_PX = 6;

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

export function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Pixels per inch at the wall, from two points marked on something `inches` long. Null when the mark cannot be trusted. */
export function pixelsPerInch(a: Point, b: Point, inches: number): number | null {
  const pixels = distance(a, b);
  if (!Number.isFinite(inches) || inches <= 0 || !Number.isFinite(pixels) || pixels < MIN_REFERENCE_PX) return null;
  return pixels / inches;
}

/** The piece at its own proportions, as wide overall as asked. */
export function sizeToWidth(shape: Shape, widthIn: number): Sizing {
  const detail = widthIn / shape.width;
  return { detail, widthIn, heightIn: shape.height * detail };
}

/** The piece at its own proportions, with its opening as wide as asked (overall width when it has no opening). */
export function sizeToOpening(shape: Shape, openingWidthIn: number): Sizing {
  if (!shape.opening) return sizeToWidth(shape, openingWidthIn);
  return sizeToWidth(shape, (openingWidthIn * shape.width) / shape.opening.width);
}

/** How far the piece can be stretched: never so narrow or short that a fixed band would have to be squeezed. */
export function limits(shape: Shape, sizing: Sizing) {
  const smallest = (fixed: number, whole: number) =>
    fixed === 0 ? SMALLEST_IN : Math.max(SMALLEST_IN, sizing.detail * (fixed + 0.25 * (whole - fixed)));
  return {
    minWidthIn: smallest(shape.slice.left + shape.slice.right, shape.width),
    minHeightIn: smallest(shape.slice.top + shape.slice.bottom, shape.height),
    maxWidthIn: WIDEST_IN,
    maxHeightIn: TALLEST_IN,
  };
}

/** Wider or taller the way it would be built: the shelf and opening lengthen, legs and mouldings keep their size. */
export function stretch(shape: Shape, sizing: Sizing, change: { widthIn?: number; heightIn?: number }): Sizing {
  const { minWidthIn, minHeightIn, maxWidthIn, maxHeightIn } = limits(shape, sizing);
  return {
    detail: sizing.detail,
    widthIn: clamp(change.widthIn ?? sizing.widthIn, minWidthIn, maxWidthIn),
    heightIn: clamp(change.heightIn ?? sizing.heightIn, minHeightIn, maxHeightIn),
  };
}

/** The whole piece larger or smaller, proportions kept. */
export function rescale(_shape: Shape, sizing: Sizing, factor: number): Sizing {
  const least = Math.max(SMALLEST_IN / sizing.widthIn, SMALLEST_IN / sizing.heightIn);
  const most = Math.min(WIDEST_IN / sizing.widthIn, TALLEST_IN / sizing.heightIn);
  const by = clamp(Number.isFinite(factor) ? factor : 1, least, Math.max(least, most));
  return { detail: sizing.detail * by, widthIn: sizing.widthIn * by, heightIn: sizing.heightIn * by };
}

/** The opening's size once the piece is sized: everything outside it keeps its own scale. */
export function openingOf(shape: Shape, sizing: Sizing): { widthIn: number; heightIn: number } | null {
  if (!shape.opening) return null;
  return {
    widthIn: sizing.widthIn - sizing.detail * (shape.width - shape.opening.width),
    heightIn: sizing.heightIn - sizing.detail * (shape.height - shape.opening.height),
  };
}

/**
 * The (up to) nine drawImage calls that paint the piece into `box`, which stands for its overall width and
 * height: corners at their own scale, edges stretched one way, the middle both ways. Edges are rounded to
 * whole pixels and shared between neighbours, so no seam shows.
 */
export function slices(shape: Shape, sizing: Sizing, box: Box): SliceDraw[] {
  const perInchX = box.width / sizing.widthIn;
  const perInchY = box.height / sizing.heightIn;
  const fit = (first: number, last: number, room: number) => {
    const scale = first + last > room ? room / (first + last) : 1;
    return [first * scale, last * scale];
  };
  const [left, right] = fit(shape.slice.left * sizing.detail * perInchX, shape.slice.right * sizing.detail * perInchX, box.width);
  const [top, bottom] = fit(shape.slice.top * sizing.detail * perInchY, shape.slice.bottom * sizing.detail * perInchY, box.height);

  const dxs = [box.x, box.x + left, box.x + box.width - right, box.x + box.width].map(Math.round);
  const dys = [box.y, box.y + top, box.y + box.height - bottom, box.y + box.height].map(Math.round);
  const sxs = [0, shape.slice.left, shape.width - shape.slice.right, shape.width];
  const sys = [0, shape.slice.top, shape.height - shape.slice.bottom, shape.height];

  const parts: SliceDraw[] = [];
  for (let row = 0; row < 3; row += 1) {
    for (let column = 0; column < 3; column += 1) {
      const part = {
        sx: sxs[column],
        sy: sys[row],
        sw: sxs[column + 1] - sxs[column],
        sh: sys[row + 1] - sys[row],
        dx: dxs[column],
        dy: dys[row],
        dw: dxs[column + 1] - dxs[column],
        dh: dys[row + 1] - dys[row],
      };
      if (part.sw > 0 && part.sh > 0 && part.dw > 0 && part.dh > 0) parts.push(part);
    }
  }
  return parts;
}

/** Where a band of the piece begins or ends: a distance in inches, and the place in its picture (0 to 1) that falls there. */
export interface Edge {
  at: number;
  of: number;
}

/**
 * The piece as bands across and down, for building it as a surface whose middle stretches (the live
 * view): edges in inches from its left and from its top, each with the place in the picture that falls
 * there. The same division `slices` paints with. An edge that repeats the one before it (no fixed band
 * on that side) is left out, so a plain rectangle comes back as two edges each way.
 */
export function bands(shape: Shape, sizing: Sizing): { columns: Edge[]; rows: Edge[] } {
  const along = (first: number, last: number, whole: number, room: number): Edge[] => {
    const fixed = (first + last) * sizing.detail;
    // Fixed bands keep their own scale; only when there is no room for both are they squeezed to meet.
    const squeeze = fixed > room ? room / fixed : 1;
    const firstEnds = first * sizing.detail * squeeze;
    // Squeezed, the two meet at exactly one place: no sliver of a middle left by rounding.
    const lastBegins = squeeze < 1 ? firstEnds : room - last * sizing.detail;
    const edges = [
      { at: 0, of: 0 },
      { at: firstEnds, of: first / whole },
      { at: lastBegins, of: (whole - last) / whole },
      { at: room, of: 1 },
    ];
    return edges.filter((edge, index) => index === 0 || edge.at !== edges[index - 1].at || edge.of !== edges[index - 1].of);
  };
  return {
    columns: along(shape.slice.left, shape.slice.right, shape.width, sizing.widthIn),
    rows: along(shape.slice.top, shape.slice.bottom, shape.height, sizing.heightIn),
  };
}

export function describeSize(widthIn: number, heightIn: number): string {
  return `${Math.round(widthIn)} in wide × ${Math.round(heightIn)} in tall`;
}

/**
 * Roughly how far off an estimate can be from the marking alone, in whole inches: the longer the marked
 * length was on the screen, the less two fingertips' worth of error matters.
 */
export function giveOrTake(sizeIn: number, referenceScreenPx: number): number {
  if (!(referenceScreenPx > 0)) return Math.max(1, Math.ceil(sizeIn));
  return Math.max(1, Math.ceil((sizeIn * MARKING_ERROR_PX) / referenceScreenPx));
}
