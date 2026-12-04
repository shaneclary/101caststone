import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { limits, openingOf, sizeToOpening, stretch } from "../lib/wall-preview.ts";
import { getProductEntry, isFireplaceProduct } from "./products.ts";
import { WALL_PIECES, wallPiece } from "./wall-pieces.ts";

/** A WebP picture's width and height, read from its header (the extended format, which a picture with transparency uses). */
function webpSize(path: string): { width: number; height: number; transparent: boolean } {
  const bytes = readFileSync(path);
  assert.equal(bytes.toString("latin1", 0, 4), "RIFF");
  assert.equal(bytes.toString("latin1", 8, 16), "WEBPVP8X", `${path} is not an extended WebP`);
  return { width: 1 + bytes.readUIntLE(24, 3), height: 1 + bytes.readUIntLE(27, 3), transparent: (bytes[20] & 0x10) !== 0 };
}

test("every piece is a mantel in the catalogue, listed once", () => {
  const slugs = WALL_PIECES.map((piece) => piece.slug);
  assert.equal(new Set(slugs).size, slugs.length);
  for (const piece of WALL_PIECES) {
    const entry = getProductEntry(piece.slug);
    assert.ok(entry, `${piece.slug} is in the catalogue`);
    assert.equal(entry.product.name, piece.name);
    assert.ok(isFireplaceProduct(piece.slug), `${piece.slug} is a fireplace piece`);
    assert.equal(wallPiece(piece.slug), piece);
  }
});

test("each piece's numbers are those of its picture, and the picture has a see-through part", () => {
  for (const piece of WALL_PIECES) {
    const picture = webpSize(`public${piece.image}`);
    assert.deepEqual({ width: picture.width, height: picture.height }, { width: piece.width, height: piece.height }, piece.slug);
    assert.ok(picture.transparent, `${piece.slug} has transparency`);
  }
});

test("the bands that keep their size fit in the picture and leave something to stretch", () => {
  for (const piece of WALL_PIECES) {
    const { left, right, top, bottom } = piece.slice;
    for (const band of [left, right, top, bottom]) assert.ok(Number.isInteger(band) && band >= 0, `${piece.slug}: band ${band}`);
    assert.ok(left + right < piece.width, `${piece.slug} can widen`);
    assert.ok(top + bottom < piece.height, `${piece.slug} can grow taller`);
  }
});

test("the part that stretches lies inside the opening, so the opening's stated size is true after stretching", () => {
  for (const piece of WALL_PIECES) {
    const hole = piece.opening;
    assert.ok(hole, `${piece.slug} has an opening`);
    assert.ok(hole.x >= 0 && hole.y >= 0 && hole.x + hole.width <= piece.width && hole.y + hole.height <= piece.height, `${piece.slug}: the opening is in the picture`);
    assert.ok(hole.x <= piece.slice.left && piece.width - piece.slice.right <= hole.x + hole.width, `${piece.slug}: stretches sideways only within its opening`);
    assert.ok(hole.y <= piece.slice.top && piece.height - piece.slice.bottom <= hole.y + hole.height, `${piece.slug}: stretches upwards only within its opening`);
  }
});

test("sized to a 36 in firebox, each piece's opening is 36 in, and ten inches wider puts all ten into it", () => {
  for (const piece of WALL_PIECES) {
    const sized = sizeToOpening(piece, 36);
    const hole = openingOf(piece, sized);
    assert.ok(hole && Math.abs(hole.widthIn - 36) < 1e-9, piece.slug);
    const wider = stretch(piece, sized, { widthIn: sized.widthIn + 10, heightIn: sized.heightIn + 6 });
    const stretched = openingOf(piece, wider);
    assert.ok(stretched && Math.abs(stretched.widthIn - 46) < 1e-9 && Math.abs(stretched.heightIn - hole.heightIn - 6) < 1e-9, piece.slug);
    // And it can always be made at least a little narrower and shorter than it starts.
    const { minWidthIn, minHeightIn } = limits(piece, sized);
    assert.ok(minWidthIn < sized.widthIn && minHeightIn < sized.heightIn, `${piece.slug} has room to shrink`);
  }
});
