// What stands at the wall in the live view, described once, in inches, and written out twice: as a
// .glb (wall-glb.ts) for <model-viewer> and Android's AR, and as a .usdz (wall-usdz.ts) for an iPhone's
// AR Quick Look. The piece is a flat picture built in bands, so widening it lengthens the shelf and
// the opening and leaves the legs alone, with no new picture to draw. No dependencies; tested.
import { bands, type Edge, type Shape, type Sizing } from "./wall-preview.ts";

/** 3D files are measured in metres. */
export const METRES_PER_INCH = 0.0254;

/**
 * How far the piece stands off the wall, in inches. A phone's idea of where the wall is wavers by a
 * fraction of an inch; a picture lying exactly on it would flicker in and out of the wall.
 */
export const PIECE_OUT_IN = 0.75;
const SHADOW_OUT_IN = 0.25;
/** The size tag above the piece. */
const TAG_HEIGHT_IN = 2.5;
const TAG_GAP_IN = 1.5;

/** One flat, upright rectangle of picture at the wall. All distances in inches. */
export interface Panel {
  name: string;
  /** Its left edge, measured from the piece's centre line (negative is to the left). */
  left: number;
  /** Its bottom edge, measured up from the piece's foot. */
  bottom: number;
  /** How far it stands out from the wall. */
  out: number;
  /** Edges across from its left and down from its top. Two make a plain rectangle; four, a piece whose middle stretches. */
  columns: Edge[];
  rows: Edge[];
  /** Which of the model's pictures it shows. */
  picture: number;
  /** Its transparent parts: none expected ("solid"), cut away cleanly ("cutout"), or faded ("soft", for a shadow). */
  alpha: "solid" | "cutout" | "soft";
  /** Shown from behind as well (mirrored, as the back of a flat picture is). */
  twoSided: boolean;
}

export interface WallModel {
  panels: Panel[];
  /** PNG files, as bytes. Panels refer to them by position. */
  pictures: Uint8Array[];
}

export interface PieceParts {
  name: string;
  shape: Shape;
  sizing: Sizing;
  /** The cut-out: which picture. */
  picture: number;
  /** A size tag to stand above the piece: which picture, and its width ÷ height. */
  tag: { picture: number; aspect: number } | null;
  /**
   * A soft shadow to lie on the wall behind the piece: which picture; how wide a margin that picture
   * leaves around the silhouette, in the cut-out's own pixels; and how far the shadow hangs below the
   * piece, in inches (light comes from above).
   */
  shadow: { picture: number; margin: number; dropIn: number } | null;
}

const width = (panel: Pick<Panel, "columns">) => panel.columns[panel.columns.length - 1].at;
const height = (panel: Pick<Panel, "rows">) => panel.rows[panel.rows.length - 1].at;

/** The panels for one piece at one size: its shadow (if any) against the wall, the piece in front of it, its tag above. */
export function piecePanels({ name, shape, sizing, picture, tag, shadow }: PieceParts): Panel[] {
  const panels: Panel[] = [];
  if (shadow) {
    // The shadow's picture is the silhouette with a margin all round, so it is banded like the piece, margin included.
    const { margin } = shadow;
    const shade = bands(
      {
        width: shape.width + 2 * margin,
        height: shape.height + 2 * margin,
        slice: { left: shape.slice.left + margin, right: shape.slice.right + margin, top: shape.slice.top + margin, bottom: shape.slice.bottom + margin },
        opening: null,
      },
      { detail: sizing.detail, widthIn: sizing.widthIn + 2 * margin * sizing.detail, heightIn: sizing.heightIn + 2 * margin * sizing.detail },
    );
    panels.push({
      name: "Shadow",
      left: -sizing.widthIn / 2 - margin * sizing.detail,
      bottom: -margin * sizing.detail - shadow.dropIn,
      out: SHADOW_OUT_IN,
      ...shade,
      picture: shadow.picture,
      alpha: "soft",
      twoSided: false,
    });
  }
  panels.push({ name, left: -sizing.widthIn / 2, bottom: 0, out: PIECE_OUT_IN, ...bands(shape, sizing), picture, alpha: "cutout", twoSided: true });
  if (tag) {
    const tagWidth = TAG_HEIGHT_IN * tag.aspect;
    panels.push({
      name: "Size",
      left: -tagWidth / 2,
      bottom: sizing.heightIn + TAG_GAP_IN,
      out: PIECE_OUT_IN,
      columns: [
        { at: 0, of: 0 },
        { at: tagWidth, of: 1 },
      ],
      rows: [
        { at: 0, of: 0 },
        { at: TAG_HEIGHT_IN, of: 1 },
      ],
      picture: tag.picture,
      alpha: "solid",
      twoSided: false,
    });
  }
  return panels;
}

export interface Corner {
  /** Across the wall from the centre line, up from the foot, and out from the wall: inches. */
  x: number;
  y: number;
  z: number;
  /** Across and down the picture, 0 to 1. */
  u: number;
  v: number;
}

/**
 * A panel's front as corners and triangles (counter-clockwise seen from the front). A band with no
 * width or height gets no triangles.
 */
export function mesh(panel: Panel): { corners: Corner[]; triangles: number[] } {
  const tall = height(panel);
  const corners: Corner[] = [];
  for (const row of panel.rows) {
    for (const column of panel.columns) {
      corners.push({ x: panel.left + column.at, y: panel.bottom + tall - row.at, z: panel.out, u: column.of, v: row.of });
    }
  }
  const across = panel.columns.length;
  const triangles: number[] = [];
  for (let row = 0; row + 1 < panel.rows.length; row += 1) {
    for (let column = 0; column + 1 < across; column += 1) {
      if (panel.columns[column + 1].at <= panel.columns[column].at || panel.rows[row + 1].at <= panel.rows[row].at) continue;
      const topLeft = row * across + column;
      const bottomLeft = topLeft + across;
      triangles.push(topLeft, bottomLeft, bottomLeft + 1, topLeft, bottomLeft + 1, topLeft + 1);
    }
  }
  return { corners, triangles };
}

/** The space the panels take up: inches across, and from lowest to highest point. */
export function extent(panels: Panel[]): { left: number; right: number; bottom: number; top: number } {
  return {
    left: Math.min(...panels.map((panel) => panel.left)),
    right: Math.max(...panels.map((panel) => panel.left + width(panel))),
    bottom: Math.min(...panels.map((panel) => panel.bottom)),
    top: Math.max(...panels.map((panel) => panel.bottom + height(panel))),
  };
}

/** Refuses what cannot be built, with the reason: both file writers call this first. */
export function check(model: WallModel): void {
  if (model.panels.length === 0) throw new RangeError("Nothing to build: no panels.");
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  model.pictures.forEach((picture, index) => {
    if (!png.every((byte, at) => picture[at] === byte)) throw new TypeError(`Picture ${index} is not a PNG.`);
  });
  for (const panel of model.panels) {
    const numbers = [panel.left, panel.bottom, panel.out, ...panel.columns.flatMap((edge) => [edge.at, edge.of]), ...panel.rows.flatMap((edge) => [edge.at, edge.of])];
    if (!numbers.every(Number.isFinite) || panel.columns.length < 2 || panel.rows.length < 2 || !(width(panel) > 0) || !(height(panel) > 0)) {
      throw new RangeError(`Panel "${panel.name}" has a size that cannot be built.`);
    }
    if (!model.pictures[panel.picture]) throw new RangeError(`Panel "${panel.name}" has no picture.`);
  }
}
