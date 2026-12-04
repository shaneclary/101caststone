import assert from "node:assert/strict";
import { test } from "node:test";
import { bands, sizeToOpening, stretch, type Shape } from "./wall-preview.ts";
import { PIECE_OUT_IN, check, extent, mesh, piecePanels, type Panel } from "./wall-scene.ts";

// The Milagro's cut-out (src/data/wall-pieces.ts).
const milagro: Shape = { width: 853, height: 665, slice: { left: 160, right: 175, top: 195, bottom: 40 }, opening: { x: 152, y: 182, width: 534, height: 483 } };
const plain: Shape = { width: 100, height: 100, slice: { left: 0, right: 0, top: 0, bottom: 0 }, opening: null };
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

test("a piece is banded where its legs, header and feet end, in inches and in its picture", () => {
  const sizing = sizeToOpening(milagro, 36); // 57.5 in wide
  const { columns, rows } = bands(milagro, sizing);
  assert.equal(columns.length, 4);
  near(columns[1].at, 160 * sizing.detail);
  near(columns[2].at, sizing.widthIn - 175 * sizing.detail);
  near(columns[3].at, sizing.widthIn);
  assert.deepEqual(columns.map((edge) => edge.of), [0, 160 / 853, 678 / 853, 1]);
  near(rows[1].at, 195 * sizing.detail);
  near(rows[2].at, sizing.heightIn - 40 * sizing.detail);
  assert.deepEqual(rows.map((edge) => edge.of), [0, 195 / 665, 625 / 665, 1]);
});

test("ten inches wider is ten inches more shelf and opening: the legs and the picture's division stay as they were", () => {
  const before = sizeToOpening(milagro, 36);
  const after = stretch(milagro, before, { widthIn: before.widthIn + 10 });
  const was = bands(milagro, before).columns;
  const is = bands(milagro, after).columns;
  near(is[1].at, was[1].at); // the left leg ends where it did
  near(is[3].at - is[2].at, was[3].at - was[2].at); // the right leg is as wide as it was
  near(is[2].at - is[1].at, was[2].at - was[1].at + 10); // the middle took all ten inches
  assert.deepEqual(is.map((edge) => edge.of), was.map((edge) => edge.of));
});

test("a shape with no fixed bands is one plain rectangle", () => {
  const { columns, rows } = bands(plain, { detail: 0.4, widthIn: 40, heightIn: 30 });
  assert.deepEqual(columns, [{ at: 0, of: 0 }, { at: 40, of: 1 }]);
  assert.deepEqual(rows, [{ at: 0, of: 0 }, { at: 30, of: 1 }]);
});

test("squeezed narrower than its legs, the legs meet and the middle gets no surface", () => {
  const sizing = { detail: 0.1, widthIn: 20, heightIn: 66.5 }; // legs alone would be 33.5 in
  const { columns } = bands(milagro, sizing);
  near(columns[1].at, columns[2].at);
  const panel: Panel = { name: "Squeezed", left: -10, bottom: 0, out: 0, ...bands(milagro, sizing), picture: 0, alpha: "cutout", twoSided: false };
  // Three rows of two columns that have any width: 6 rectangles, 12 triangles.
  assert.equal(mesh(panel).triangles.length, 36);
});

test("the piece stands centred on its foot, clear of the wall, with its tag above and its shadow behind", () => {
  const sizing = sizeToOpening(milagro, 36);
  const [shadow, piece, tag] = piecePanels({ name: "Milagro", shape: milagro, sizing, picture: 0, tag: { picture: 1, aspect: 8 }, shadow: { picture: 2, margin: 48, dropIn: 0.5 } });
  near(piece.left, -sizing.widthIn / 2);
  assert.equal(piece.bottom, 0);
  assert.equal(piece.out, PIECE_OUT_IN);
  assert.equal(piece.alpha, "cutout");
  assert.equal(piece.twoSided, true);

  near(tag.bottom, sizing.heightIn + 1.5);
  near(tag.left, -10); // 2.5 in tall at 8:1 is 20 in wide, centred
  assert.equal(tag.alpha, "solid");

  // The shadow lies nearer the wall, reaches past the piece by its margin on every side, and hangs half an inch low.
  assert.ok(shadow.out < piece.out && shadow.out > 0);
  assert.equal(shadow.alpha, "soft");
  const reach = 48 * sizing.detail;
  near(shadow.left, piece.left - reach);
  near(shadow.bottom, -reach - 0.5);
  const space = extent([shadow]);
  near(space.right, sizing.widthIn / 2 + reach);
  near(space.top, sizing.heightIn + reach - 0.5);
  // And it is banded with the piece: its bands begin and end across the wall exactly where the piece's do.
  for (const which of [1, 2]) near(shadow.left + shadow.columns[which].at, piece.left + piece.columns[which].at);
});

test("without a tag or a shadow there is only the piece", () => {
  const panels = piecePanels({ name: "Outline", shape: plain, sizing: { detail: 0.4, widthIn: 40, heightIn: 30 }, picture: 0, tag: null, shadow: null });
  assert.deepEqual(panels.map((panel) => panel.name), ["Outline"]);
  assert.deepEqual(extent(panels), { left: -20, right: 20, bottom: 0, top: 30 });
});

test("a panel's surface: corners from the top-left, the picture the right way up, triangles facing the viewer", () => {
  const sizing = sizeToOpening(milagro, 36);
  const [piece] = piecePanels({ name: "Milagro", shape: milagro, sizing, picture: 0, tag: null, shadow: null });
  const { corners, triangles } = mesh(piece);
  assert.equal(corners.length, 16);
  assert.equal(triangles.length, 9 * 2 * 3);
  near(corners[0].x, -sizing.widthIn / 2);
  near(corners[0].y, sizing.heightIn);
  assert.deepEqual([corners[0].u, corners[0].v], [0, 0]);
  near(corners[15].x, sizing.widthIn / 2);
  near(corners[15].y, 0);
  assert.deepEqual([corners[15].u, corners[15].v], [1, 1]);
  assert.ok(corners.every((corner) => corner.z === PIECE_OUT_IN));
  for (let at = 0; at < triangles.length; at += 3) {
    const [a, b, c] = [corners[triangles[at]], corners[triangles[at + 1]], corners[triangles[at + 2]]];
    assert.ok((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) > 0, "counter-clockwise from the front");
  }
});

test("what cannot be built is refused, with the reason", () => {
  const panel: Panel = { name: "P", left: 0, bottom: 0, out: 0, columns: [{ at: 0, of: 0 }, { at: 10, of: 1 }], rows: [{ at: 0, of: 0 }, { at: 10, of: 1 }], picture: 0, alpha: "solid", twoSided: false };
  check({ panels: [panel], pictures: [png] });
  assert.throws(() => check({ panels: [], pictures: [png] }), RangeError);
  assert.throws(() => check({ panels: [{ ...panel, columns: [{ at: 0, of: 0 }, { at: 0, of: 1 }] }], pictures: [png] }), RangeError);
  assert.throws(() => check({ panels: [{ ...panel, left: Number.NaN }], pictures: [png] }), RangeError);
  assert.throws(() => check({ panels: [{ ...panel, picture: 3 }], pictures: [png] }), RangeError);
  assert.throws(() => check({ panels: [panel], pictures: [new Uint8Array([0xff, 0xd8, 0xff])] }), TypeError);
});
