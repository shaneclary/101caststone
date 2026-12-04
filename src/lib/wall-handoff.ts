// What the wall preview (/on-your-wall) passes to the inquiry form when a visitor chooses "Send this":
// kept in the browser tab's sessionStorage for the one page change, then removed. No dependencies.
import { describeSize } from "./wall-preview.ts";

export const WALL_HANDOFF_KEY = "wall-preview";

export interface WallHandoff {
  /** The design placed, by its catalogue name; empty for a plain outline. */
  piece: string;
  widthIn: number;
  heightIn: number;
  opening: { widthIn: number; heightIn: number } | null;
  /** How far off the photo's estimate may be, in inches; 0 when the size was set by hand with no photo to estimate from. */
  giveOrTakeIn: number;
  /** The visitor's own measurement, as typed, when the length they marked was their firebox opening. */
  fireboxWidth: string;
  /** The picture of their wall with the piece on it, as a JPEG data URL; empty when there is none. */
  image: string;
}

/** The line the form's message starts with. Says plainly where the numbers come from: a photo, or the visitor's own choosing. */
export function handoffMessage(handoff: WallHandoff): string {
  const what = handoff.piece ? `the ${handoff.piece}` : "a piece";
  const opening = handoff.opening
    ? `, with an opening about ${Math.round(handoff.opening.widthIn)} × ${Math.round(handoff.opening.heightIn)} in`
    : "";
  const source =
    handoff.giveOrTakeIn > 0 ? `These are estimates from a photo, give or take ${handoff.giveOrTakeIn} in.` : "Sized by eye in the live view, not measured.";
  return `From the wall preview: ${what}, about ${describeSize(handoff.widthIn, handoff.heightIn)}${opening}. ${source}`;
}

const positive = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

/** The stored hand-off, or null for anything that is not one (nothing stored, another site's data, a stale shape). */
export function readHandoff(raw: string | null | undefined): WallHandoff | null {
  if (!raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const value = data as Record<string, unknown>;
  if (typeof value.piece !== "string" || !positive(value.widthIn) || !positive(value.heightIn)) return null;
  if (value.giveOrTakeIn !== 0 && !positive(value.giveOrTakeIn)) return null;
  const opening = value.opening as Record<string, unknown> | null | undefined;
  if (opening != null && (typeof opening !== "object" || !positive(opening.widthIn) || !positive(opening.heightIn))) return null;
  const image = typeof value.image === "string" && value.image.startsWith("data:image/jpeg;base64,") ? value.image : "";
  const fireboxWidth = typeof value.fireboxWidth === "string" && /^\d{1,3}(\.\d{1,2})?$/.test(value.fireboxWidth) ? value.fireboxWidth : "";
  return {
    piece: value.piece.slice(0, 120),
    widthIn: value.widthIn,
    heightIn: value.heightIn,
    opening: opening ? { widthIn: opening.widthIn as number, heightIn: opening.heightIn as number } : null,
    giveOrTakeIn: value.giveOrTakeIn,
    fireboxWidth,
    image,
  };
}

/** The hand-off's picture as the bytes of a JPEG file, to attach to the inquiry; null when there is none. */
export function handoffImageBytes(handoff: WallHandoff): Uint8Array | null {
  const comma = handoff.image.indexOf(",");
  if (comma < 0) return null;
  try {
    const bytes = Uint8Array.from(atob(handoff.image.slice(comma + 1)), (character) => character.charCodeAt(0));
    // A JPEG starts FF D8: anything else is not a picture to pass on.
    return bytes[0] === 0xff && bytes[1] === 0xd8 ? bytes : null;
  } catch {
    return null;
  }
}
