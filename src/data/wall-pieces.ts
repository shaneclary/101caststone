// Pieces that can be placed on a visitor's wall photo (/on-your-wall). Each is a design from the
// catalogue, cut out of its own photo and straightened to a front view (scripts/wall/README.md).
// The numbers are pixels of that cut-out. No real-world size is stored: mantels are made to order, so
// the visitor's own marked length sets the scale and they stretch the piece to suit their wall.
import type { Shape } from "@/lib/wall-preview";

export interface WallPiece extends Shape {
  /** The catalogue design it shows: its slug under /collections. */
  slug: string;
  name: string;
  image: string;
  /** Stands on the floor or hearth, or hangs on the wall. Decides where a new piece is first put. */
  stands: boolean;
}

export const WALL_PIECES: WallPiece[] = [
  {
    slug: "milagro",
    name: "Milagro",
    image: "/images/wall/milagro.webp",
    width: 853,
    height: 665,
    slice: { left: 160, right: 175, top: 195, bottom: 40 },
    opening: { x: 152, y: 182, width: 534, height: 483 },
    stands: true,
  },
  {
    slug: "contemporary-surround",
    name: "Contemporary Surround",
    image: "/images/wall/contemporary-surround.webp",
    width: 834,
    height: 481,
    // The bands end exactly at the opening, so each mitred corner stays whole.
    slice: { left: 150, right: 147, top: 144, bottom: 149 },
    opening: { x: 149, y: 143, width: 539, height: 190 },
    stands: false,
  },
];

/** For any other piece: a plain outline to size, with no picture. */
export const OUTLINE: Shape = { width: 100, height: 100, slice: { left: 0, right: 0, top: 0, bottom: 0 }, opening: null };
export const OUTLINE_ID = "outline";

export function wallPiece(slug: string | undefined | null): WallPiece | undefined {
  return WALL_PIECES.find((piece) => piece.slug === slug);
}

/** The sample wall (scripts/wall/sample-wall.mjs): 20 pixels to the inch, a 36 in firebox opening. */
export const SAMPLE_WALL = {
  image: "/images/wall/sample-wall.jpg",
  width: 1600,
  height: 1200,
  /** The opening's left and right edges at mid-height, and what that length is. */
  reference: { a: { x: 440, y: 800 }, b: { x: 1160, y: 800 }, inches: 36 },
  /** The hearth line: where a piece that stands is first put. */
  floor: 1100,
};
