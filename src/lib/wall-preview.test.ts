import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type Shape,
  describeSize,
  giveOrTake,
  limits,
  openingOf,
  pixelsPerInch,
  rescale,
  sizeToOpening,
  sizeToWidth,
  slices,
  stretch,
} from "./wall-preview.ts";

// The Milagro cut-out's real numbers (src/data/wall-pieces.ts).
const mantel: Shape = {
  width: 853,
  height: 665,
  slice: { left: 160, right: 175, top: 195, bottom: 40 },
  opening: { x: 152, y: 182, width: 534, height: 483 },
};
const outline: Shape = { width: 100, height: 100, slice: { left: 0, right: 0, top: 0, bottom: 0 }, opening: null };
const close = (actual: number, expected: number, within = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= within, `${actual} is not within ${within} of ${expected}`);

test("scale: a known length marked on the photo gives pixels per inch", () => {
  assert.equal(pixelsPerInch({ x: 100, y: 200 }, { x: 430, y: 200 }, 11), 30);
  close(pixelsPerInch({ x: 0, y: 0 }, { x: 300, y: 400 }, 50)!, 10); // any direction
});

test("scale: no answer from a mark too short to trust, or a length that is not a positive number", () => {
  assert.equal(pixelsPerInch({ x: 0, y: 0 }, { x: 20, y: 0 }, 11), null);
  assert.equal(pixelsPerInch({ x: 0, y: 0 }, { x: 300, y: 0 }, 0), null);
  assert.equal(pixelsPerInch({ x: 0, y: 0 }, { x: 300, y: 0 }, -4), null);
  assert.equal(pixelsPerInch({ x: 0, y: 0 }, { x: 300, y: 0 }, Number.NaN), null);
});

test("sizing: the piece at its own proportions around an opening of a given width", () => {
  const sizing = sizeToOpening(mantel, 36);
  close(sizing.detail, 36 / 534);
  close(sizing.widthIn, (853 * 36) / 534);
  close(sizing.heightIn, (665 * 36) / 534);
  const opening = openingOf(mantel, sizing)!;
  close(opening.widthIn, 36);
  close(opening.heightIn, (483 * 36) / 534);
});

test("sizing: or at its own proportions for an overall width; a plain outline has no opening", () => {
  const sizing = sizeToWidth(mantel, 60);
  close(sizing.widthIn, 60);
  close(sizing.heightIn, (60 * 665) / 853);
  assert.equal(openingOf(outline, sizeToWidth(outline, 48)), null);
});

test("stretching wider lengthens the shelf and the opening; legs, mouldings and height stay as they were", () => {
  const before = sizeToOpening(mantel, 36);
  const after = stretch(mantel, before, { widthIn: before.widthIn + 10 });
  close(after.widthIn, before.widthIn + 10);
  close(after.heightIn, before.heightIn);
  close(after.detail, before.detail);
  close(openingOf(mantel, after)!.widthIn, 46);
  close(openingOf(mantel, after)!.heightIn, openingOf(mantel, before)!.heightIn);
});

test("stretching taller lengthens the legs and the opening only", () => {
  const before = sizeToOpening(mantel, 36);
  const after = stretch(mantel, before, { heightIn: before.heightIn + 6 });
  close(after.widthIn, before.widthIn);
  close(openingOf(mantel, after)!.heightIn, openingOf(mantel, before)!.heightIn + 6);
  close(openingOf(mantel, after)!.widthIn, 36);
});

test("stretching stops before the parts that do not stretch would have to be squeezed, and at a sane maximum", () => {
  const sizing = sizeToOpening(mantel, 36);
  const { minWidthIn, minHeightIn, maxWidthIn, maxHeightIn } = limits(mantel, sizing);
  assert.ok(minWidthIn > sizing.detail * (160 + 175), "the minimum leaves the legs whole");
  assert.ok(minHeightIn > sizing.detail * (195 + 40), "the minimum leaves the header and feet whole");
  close(stretch(mantel, sizing, { widthIn: 1 }).widthIn, minWidthIn);
  close(stretch(mantel, sizing, { heightIn: 1 }).heightIn, minHeightIn);
  close(stretch(mantel, sizing, { widthIn: 100000 }).widthIn, maxWidthIn);
  close(stretch(mantel, sizing, { heightIn: 100000 }).heightIn, maxHeightIn);
  assert.ok(openingOf(mantel, stretch(mantel, sizing, { widthIn: 1 }))!.widthIn > 0);
});

test("resizing the whole piece keeps its proportions, opening included", () => {
  const before = stretch(mantel, sizeToOpening(mantel, 36), { widthIn: 70 });
  const after = rescale(mantel, before, 1.5);
  close(after.widthIn, 105);
  close(after.heightIn, before.heightIn * 1.5);
  close(after.detail, before.detail * 1.5);
  close(openingOf(mantel, after)!.widthIn, openingOf(mantel, before)!.widthIn * 1.5);
  // Never to nothing, never to the size of a building.
  assert.ok(rescale(mantel, before, 0.0001).widthIn >= 4);
  assert.ok(rescale(mantel, before, 10000).widthIn <= 480);
});

test("drawing: at its own proportions the nine parts are drawn exactly as they are in the picture", () => {
  const sizing = sizeToOpening(mantel, 36);
  const parts = slices(mantel, sizing, { x: 0, y: 0, width: 853, height: 665 });
  assert.equal(parts.length, 9);
  for (const part of parts) {
    assert.deepEqual([part.dx, part.dy, part.dw, part.dh], [part.sx, part.sy, part.sw, part.sh]);
  }
  const area = parts.reduce((sum, part) => sum + part.sw * part.sh, 0);
  assert.equal(area, 853 * 665, "the parts cover the picture once");
});

test("drawing: stretched, the corners keep their size, the middle takes the difference, and no gap opens between parts", () => {
  const sizing = stretch(mantel, sizeToOpening(mantel, 36), { widthIn: (853 * 36) / 534 + (200 * 36) / 534, heightIn: (665 * 36) / 534 + (100 * 36) / 534 });
  // One screen pixel per picture pixel in the parts that do not stretch.
  const parts = slices(mantel, sizing, { x: 10, y: 20, width: 1053, height: 765 });
  const at = (sx: number, sy: number) => parts.find((part) => part.sx === sx && part.sy === sy)!;
  assert.deepEqual([at(0, 0).dw, at(0, 0).dh], [160, 195]);
  assert.deepEqual([at(160, 0).dw, at(160, 0).dh], [718, 195]); // 518 of shelf drawn 718 wide
  assert.deepEqual([at(0, 195).dw, at(0, 195).dh], [160, 530]); // 430 of leg drawn 530 tall
  assert.deepEqual([at(678, 625).dx, at(678, 625).dy, at(678, 625).dw, at(678, 625).dh], [10 + 1053 - 175, 20 + 765 - 40, 175, 40]);
  for (const row of [0, 195, 625]) {
    const inRow = parts.filter((part) => part.sy === row).sort((a, b) => a.dx - b.dx);
    assert.equal(inRow[0].dx, 10);
    assert.equal(inRow[0].dx + inRow[0].dw, inRow[1].dx);
    assert.equal(inRow[1].dx + inRow[1].dw, inRow[2].dx);
    assert.equal(inRow[2].dx + inRow[2].dw, 10 + 1053);
  }
});

test("drawing: a box too small for the fixed parts shrinks them rather than drawing anything inside out", () => {
  const parts = slices(mantel, sizeToOpening(mantel, 36), { x: 0, y: 0, width: 100, height: 60 });
  assert.ok(parts.length >= 4);
  for (const part of parts) assert.ok(part.dw > 0 && part.dh > 0 && part.sw > 0 && part.sh > 0);
  assert.equal(Math.max(...parts.map((part) => part.dx + part.dw)), 100);
  assert.equal(Math.max(...parts.map((part) => part.dy + part.dh)), 60);
});

test("drawing: a plain outline is one part", () => {
  const parts = slices(outline, sizeToWidth(outline, 48), { x: 5, y: 5, width: 200, height: 200 });
  assert.deepEqual(parts, [{ sx: 0, sy: 0, sw: 100, sh: 100, dx: 5, dy: 5, dw: 200, dh: 200 }]);
});

test("the estimate is worded in whole inches", () => {
  assert.equal(describeSize(63.6, 51.2), "64 in wide × 51 in tall");
  assert.equal(describeSize(36, 30.5), "36 in wide × 31 in tall");
});

test("give or take: a longer mark on the screen means a tighter estimate, never tighter than an inch", () => {
  assert.equal(giveOrTake(60, 300), 2); // two fingertips' worth of error over 300 px is 2%: 1.2 in, rounded up
  assert.equal(giveOrTake(60, 100), 4);
  assert.equal(giveOrTake(12, 600), 1);
  assert.ok(giveOrTake(60, 150) > giveOrTake(60, 600));
});

test("worked example: paper marks the scale, the mantel takes its place on the photo at true size", () => {
  // An 11 in sheet spans 330 px of the photo: 30 px per inch.
  const perInch = pixelsPerInch({ x: 500, y: 900 }, { x: 830, y: 900 }, 11)!;
  const sizing = sizeToOpening(mantel, 36);
  close(sizing.widthIn * perInch, (853 * 36 * 30) / 534, 1e-6); // 1725 px on the photo
  close(openingOf(mantel, sizing)!.widthIn * perInch, 1080);
});
