// Small rules shared by the staff portal's screens and their tests. Dependency-free (runs under `node --test`).
// The status values and length limits repeat the check constraints in supabase/migrations.

import type { PieceDetails } from "./database.types.ts";

export interface StatusOption {
  value: string;
  label: string;
}

export const INQUIRY_STATUSES: StatusOption[] = [
  { value: "new", label: "New" },
  { value: "contacted", label: "Contacted" },
  { value: "quoted", label: "Quoted" },
  { value: "won", label: "Won" },
  { value: "closed", label: "Closed" },
];

export const PIECE_STATUSES: StatusOption[] = [
  { value: "draft", label: "Draft" },
  { value: "ready", label: "Ready" },
  { value: "archived", label: "Archived" },
];

export const statusLabel = (options: StatusOption[], value: string) =>
  options.find((option) => option.value === value)?.label ?? value;

export type ParsedInches = { ok: true; value: number | null } | { ok: false };

/** A dimension field: blank is "not measured"; otherwise inches with up to two decimals, as the database stores it. */
export function parseInches(input: string): ParsedInches {
  const text = input.trim();
  if (text === "") return { ok: true, value: null };
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(text) || Number(text) <= 0) return { ok: false };
  return { ok: true, value: Number(text) };
}

export function formatDimensions(piece: { width_in: number | null; height_in: number | null; depth_in: number | null }): string {
  const parts = [
    piece.width_in != null && `${piece.width_in} W`,
    piece.height_in != null && `${piece.height_in} H`,
    piece.depth_in != null && `${piece.depth_in} D`,
  ].filter(Boolean);
  return parts.length > 0 ? `${parts.join(" × ")} in` : "";
}

/** The piece form as typed: sizes are text until saved. */
export interface PieceFormValues {
  name: string;
  category: string;
  product_slug: string;
  width: string;
  height: string;
  depth: string;
  color: string;
  texture: string;
  location: string;
  notes: string;
}

export type PieceFormErrors = Partial<Record<keyof PieceFormValues, string>>;

export const emptyPieceForm = (): PieceFormValues => ({
  name: "", category: "", product_slug: "", width: "", height: "", depth: "", color: "", texture: "", location: "", notes: "",
});

const sizeText = (value: number | null) => (value === null ? "" : String(value));

export const pieceFormFrom = (piece: PieceDetails): PieceFormValues => ({
  name: piece.name,
  category: piece.category,
  product_slug: piece.product_slug,
  width: sizeText(piece.width_in),
  height: sizeText(piece.height_in),
  depth: sizeText(piece.depth_in),
  color: piece.color,
  texture: piece.texture,
  location: piece.location,
  notes: piece.notes,
});

const TEXT_LIMITS: [keyof PieceFormValues, number][] = [
  ["name", 120],
  ["category", 60],
  ["product_slug", 80],
  ["color", 60],
  ["texture", 60],
  ["location", 120],
  ["notes", 5000],
];

export function readPieceForm(values: PieceFormValues): { ok: true; details: PieceDetails } | { ok: false; errors: PieceFormErrors } {
  const errors: PieceFormErrors = {};
  const name = values.name.trim();
  if (!name) errors.name = "Give the piece a name.";
  for (const [field, limit] of TEXT_LIMITS) {
    if (values[field].trim().length > limit) errors[field] = `Please keep this under ${limit} characters.`;
  }
  const sizes = { width: parseInches(values.width), height: parseInches(values.height), depth: parseInches(values.depth) };
  for (const field of ["width", "height", "depth"] as const) {
    if (!sizes[field].ok) errors[field] = "Inches as a number, for example 54.5.";
  }
  if (Object.keys(errors).length > 0 || !sizes.width.ok || !sizes.height.ok || !sizes.depth.ok) return { ok: false, errors };
  return {
    ok: true,
    details: {
      name,
      category: values.category.trim(),
      product_slug: values.product_slug.trim(),
      width_in: sizes.width.value,
      height_in: sizes.height.value,
      depth_in: sizes.depth.value,
      color: values.color.trim(),
      texture: values.texture.trim(),
      location: values.location.trim(),
      notes: values.notes.trim(),
    },
  };
}

export function mediaSummary(media: { kind: string }[]): string {
  const count = (kind: string, noun: string) => {
    const total = media.filter((item) => item.kind === kind).length;
    return total > 0 ? `${total} ${noun}${total === 1 ? "" : "s"}` : "";
  };
  return [count("video", "video"), count("photo", "photo")].filter(Boolean).join(" · ") || "No video or photos yet";
}
