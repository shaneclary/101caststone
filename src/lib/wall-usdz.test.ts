import assert from "node:assert/strict";
import { test } from "node:test";
import { crc32 } from "node:zlib";
import { sizeToOpening, stretch, type Shape } from "./wall-preview.ts";
import { METRES_PER_INCH, extent, piecePanels, type Panel } from "./wall-scene.ts";
import { buildSteppedUsdz, buildUsdz, type Step } from "./wall-usdz.ts";

const png = (extra: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array.from({ length: extra }, (_, i) => (i * 7) % 251)]);
const milagro: Shape = { width: 853, height: 665, slice: { left: 160, right: 175, top: 195, bottom: 40 }, opening: { x: 152, y: 182, width: 534, height: 483 } };
const sizing = sizeToOpening(milagro, 36); // 57.5 in wide, 44.8 in tall
const pictures = [png(700), png(90), png(300)];
const onWall = piecePanels({ name: "Milagro", shape: milagro, sizing, picture: 0, tag: { picture: 1, aspect: 8 }, shadow: { picture: 2, margin: 48, dropIn: 0.5 } });
const onFloor = piecePanels({ name: "Milagro", shape: milagro, sizing, picture: 0, tag: { picture: 1, aspect: 8 }, shadow: null });

/** Takes a zip apart from its local headers, checking each against the directory at the end. */
function unzip(file: Uint8Array) {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const files: { name: string; bytes: Uint8Array; dataAt: number }[] = [];
  let at = 0;
  while (view.getUint32(at, true) === 0x04034b50) {
    assert.equal(view.getUint16(at + 6, true), 0, "no flags");
    assert.equal(view.getUint16(at + 8, true), 0, "stored, not compressed");
    const size = view.getUint32(at + 18, true);
    assert.equal(view.getUint32(at + 22, true), size);
    const nameLength = view.getUint16(at + 26, true);
    const extraLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(file.subarray(at + 30, at + 30 + nameLength));
    const dataAt = at + 30 + nameLength + extraLength;
    const bytes = file.subarray(dataAt, dataAt + size);
    assert.equal(view.getUint32(at + 14, true), crc32(bytes), `checksum of ${name}`);
    files.push({ name, bytes, dataAt });
    at = dataAt + size;
  }
  // The directory: one record per file, pointing back at its header.
  const directoryAt = at;
  let headerAt = 0;
  for (const entry of files) {
    assert.equal(view.getUint32(at, true), 0x02014b50);
    const nameLength = view.getUint16(at + 28, true);
    assert.equal(new TextDecoder().decode(file.subarray(at + 46, at + 46 + nameLength)), entry.name);
    assert.equal(view.getUint32(at + 16, true), crc32(entry.bytes));
    assert.equal(view.getUint32(at + 24, true), entry.bytes.length);
    assert.equal(view.getUint32(at + 42, true), headerAt, `where ${entry.name}'s header is`);
    headerAt = entry.dataAt + entry.bytes.length;
    at += 46 + nameLength;
  }
  assert.equal(view.getUint32(at, true), 0x06054b50, "ends with the end record");
  assert.equal(view.getUint16(at + 10, true), files.length);
  assert.equal(view.getUint32(at + 12, true), at - directoryAt);
  assert.equal(view.getUint32(at + 16, true), directoryAt);
  assert.equal(at + 22, file.byteLength, "nothing follows the end record");
  return files;
}

const layerOf = (file: Uint8Array) => new TextDecoder().decode(unzip(file)[0].bytes);
/** The numbers of one attribute of one mesh, e.g. the points of "Milagro_1". */
function rows(layer: string, prim: string, attribute: string): number[][] {
  const from = layer.indexOf(`def Xform "${prim}"`);
  assert.ok(from >= 0, `${prim} is in the file`);
  const open = layer.indexOf(`${attribute} = [`, from) + attribute.length + 4; // past the "[]" in the attribute's own type
  const list = layer.slice(open, layer.indexOf("]", open));
  return [...list.matchAll(/\(([^)]*)\)/g)].map((match) => match[1].split(",").map(Number));
}
const metres = (inches: number) => inches * METRES_PER_INCH;
const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-5, `${actual} is not ${expected}`);

test("a .usdz is a zip with nothing compressed, the scene first, and every file's bytes on a 64-byte boundary", () => {
  const files = unzip(buildUsdz({ panels: onWall, pictures }, "wall"));
  assert.deepEqual(files.map((file) => file.name), ["model.usda", "textures/Picture_0.png", "textures/Picture_1.png", "textures/Picture_2.png"]);
  for (const file of files) assert.equal(file.dataAt % 64, 0, `${file.name} starts at ${file.dataAt}`);
  pictures.forEach((picture, index) => assert.deepEqual(Array.from(files[index + 1].bytes), Array.from(picture)));
});

test("the scene says metres, y up, and which kind of surface to look for", () => {
  const wall = layerOf(buildUsdz({ panels: onWall, pictures }, "wall"));
  assert.ok(wall.startsWith("#usda 1.0\n"));
  assert.match(wall, /metersPerUnit = 1\n/);
  assert.match(wall, /upAxis = "Y"\n/);
  assert.match(wall, /defaultPrim = "Root"\n/);
  assert.match(wall, /token preliminary:anchoring:type = "plane"\n/);
  assert.match(wall, /token preliminary:planeAnchoring:alignment = "vertical"\n/);
  const floor = layerOf(buildUsdz({ panels: onFloor, pictures }, "floor"));
  assert.match(floor, /token preliminary:planeAnchoring:alignment = "horizontal"\n/);
  // One size only: nothing to tap.
  assert.ok(!wall.includes("Preliminary_Behavior"));
});

test("for a wall the piece lies on its back: face out of the wall (+y), top towards -z, centred where the phone is aimed", () => {
  const layer = layerOf(buildUsdz({ panels: onWall, pictures }, "wall"));
  const points = rows(layer, "Milagro_1", "point3f[] points");
  const space = extent(onWall);
  const middle = (space.bottom + space.top) / 2;
  // Top-left corner first: left edge, 0.75 in out from the wall, as far up the wall (-z) as its top is above the middle.
  close(points[0][0], metres(-sizing.widthIn / 2));
  close(points[0][1], metres(0.75));
  close(points[0][2], -metres(sizing.heightIn - middle));
  // Bottom-right corner (the sixteenth): its foot, below the middle.
  close(points[15][0], metres(sizing.widthIn / 2));
  close(points[15][2], metres(middle));
  assert.ok(points.every((point) => Math.abs(point[1] - metres(0.75)) < 1e-5), "flat, at one distance from the wall");
  const normals = rows(layer, "Milagro_1", "normal3f[] normals");
  assert.deepEqual(normals[0], [0, 1, 0]); // the face looks out of the wall
  assert.deepEqual(normals[16], [0, -1, 0]); // its back looks into it
  // The shadow is nearer the wall than the piece; the tag is further up it.
  assert.ok(rows(layer, "Shadow_0", "point3f[] points").every((point) => point[1] < metres(0.75) && point[1] > 0));
  assert.ok(rows(layer, "Size_2", "point3f[] points").every((point) => point[2] < points[0][2]));
});

test("for the floor the piece stands upright on y = 0, facing +z", () => {
  const layer = layerOf(buildUsdz({ panels: onFloor, pictures }, "floor"));
  const points = rows(layer, "Milagro_0", "point3f[] points");
  close(points[0][1], metres(sizing.heightIn));
  close(points[15][1], 0);
  close(points[15][0] - points[0][0], metres(sizing.widthIn)); // 57.5 in: 1.4606 m
  assert.ok(Math.abs(points[15][0] - points[0][0] - 1.4606) < 1e-4);
  assert.ok(points.every((point) => Math.abs(point[2] - metres(0.75)) < 1e-5));
  assert.deepEqual(rows(layer, "Milagro_0", "normal3f[] normals")[0], [0, 0, 1]);
});

test("triangles face the way their normals say, on the wall and on the floor", () => {
  for (const [panels, placement] of [[onWall, "wall"], [onFloor, "floor"]] as const) {
    const layer = layerOf(buildUsdz({ panels, pictures }, placement));
    for (const panel of panels) {
      const prim = `${panel.name}_${panels.indexOf(panel)}`;
      const points = rows(layer, prim, "point3f[] points");
      const normals = rows(layer, prim, "normal3f[] normals");
      const from = layer.indexOf(`def Xform "${prim}"`);
      const open = layer.indexOf("int[] faceVertexIndices = [", from) + 27;
      const indices = layer.slice(open, layer.indexOf("]", open)).split(",").map(Number);
      assert.equal(indices.length % 3, 0);
      for (let at = 0; at < indices.length; at += 3) {
        const [a, b, c] = [points[indices[at]], points[indices[at + 1]], points[indices[at + 2]]];
        const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const normal = normals[indices[at]];
        assert.ok(cross[0] * normal[0] + cross[1] * normal[1] + cross[2] * normal[2] > 0, `${prim}: triangle and normal agree`);
      }
    }
  }
});

test("the picture is the right way up (USD counts up from a picture's bottom edge) and each surface has its material", () => {
  const layer = layerOf(buildUsdz({ panels: onWall, pictures }, "wall"));
  const st = rows(layer, "Milagro_1", "texCoord2f[] primvars:st");
  assert.deepEqual(st[0], [0, 1]); // top-left corner of the piece shows the picture's top-left
  assert.deepEqual(st[15], [1, 0]);
  assert.match(layer, /rel material:binding = <\/Materials\/Picture_0_cutout>/);
  assert.match(layer, /rel material:binding = <\/Materials\/Picture_1_solid>/);
  assert.match(layer, /rel material:binding = <\/Materials\/Picture_2_soft>/);
  const material = (name: string) => layer.slice(layer.indexOf(`def Material "${name}"`), layer.indexOf("token outputs:surface\n", layer.indexOf(`def Material "${name}"`)));
  assert.match(material("Picture_0_cutout"), /asset inputs:file = @textures\/Picture_0\.png@/);
  assert.match(material("Picture_0_cutout"), /inputs:opacity\.connect[^\n]*\n\s*float inputs:opacityThreshold = 0\.5/);
  assert.match(material("Picture_2_soft"), /inputs:opacity\.connect/);
  assert.ok(!material("Picture_2_soft").includes("opacityThreshold"), "a shadow fades; it is not cut");
  assert.ok(!material("Picture_1_solid").includes("inputs:opacity"), "a tag is solid");
});

/** Two sizes with a button each way, as the live view builds them. */
function twoSteps(): Step[] {
  const wider = stretch(milagro, sizing, { widthIn: sizing.widthIn + 2 });
  const button = (name: string, left: number, bottom: number): Panel => ({
    name,
    left,
    bottom,
    out: 0.75,
    columns: [{ at: 0, of: 0 }, { at: 9, of: 1 }],
    rows: [{ at: 0, of: 0 }, { at: 4.5, of: 1 }],
    picture: 2,
    alpha: "solid",
    twoSided: false,
  });
  return [
    { panels: piecePanels({ name: "Milagro", shape: milagro, sizing, picture: 0, tag: { picture: 1, aspect: 8 }, shadow: null }), buttons: [{ panel: button("Wider", 1, 50), to: 1 }] },
    { panels: piecePanels({ name: "Milagro", shape: milagro, sizing: wider, picture: 0, tag: { picture: 1, aspect: 8 }, shadow: null }), buttons: [{ panel: button("Narrower", -10, 50), to: 0 }] },
  ];
}

test("several sizes in one file: all but the first hidden as the scene opens, and a tap on a button swaps one for the next", () => {
  const file = buildSteppedUsdz(pictures, twoSteps(), 0, "wall");
  assert.equal(unzip(file).length, 4, "the pictures are stored once, however many sizes show them");
  const layer = new TextDecoder().decode(unzip(file)[0].bytes);
  assert.match(layer, /def Xform "Choice_0"/);
  assert.match(layer, /def Xform "Choice_1"/);
  // The second size is two inches wider.
  const first = rows(layer, "Choice_0", "point3f[] points");
  const second = rows(layer, "Choice_1", "point3f[] points");
  close(second[3][0] - second[0][0] - (first[3][0] - first[0][0]), metres(2));

  const behaviours = layer.slice(layer.indexOf('def Scope "Behaviors"'));
  const start = behaviours.slice(behaviours.indexOf('def Preliminary_Behavior "Start"'), behaviours.indexOf('def Preliminary_Behavior "Step_0_0"'));
  assert.match(start, /token info:id = "SceneTransition"\n\s*token type = "enter"/);
  assert.match(start, /rel affectedObjects = <\/Root\/Scenes\/Scene\/Choice_1>\n[\s\S]*token info:id = "Visibility"[\s\S]*token type = "hide"/);
  assert.ok(!start.includes("Choice_0>"), "the size it opens at is left showing");

  const step = behaviours.slice(behaviours.indexOf('def Preliminary_Behavior "Step_0_0"'), behaviours.indexOf('def Preliminary_Behavior "Step_1_0"'));
  assert.match(step, /def Preliminary_Trigger "Trigger"\s*\{\s*rel affectedObjects = <\/Root\/Scenes\/Scene\/Choice_0\/Button_0>\s*token info:id = "TapGesture"/);
  assert.match(step, /rel actions = \[<Hide>, <Show>\]/);
  assert.match(step, /def Preliminary_Action "Hide"\s*\{\s*rel affectedObjects = <\/Root\/Scenes\/Scene\/Choice_0>[\s\S]*token type = "hide"/);
  assert.match(step, /def Preliminary_Action "Show"\s*\{\s*rel affectedObjects = <\/Root\/Scenes\/Scene\/Choice_1>[\s\S]*token type = "show"/);
  // Every path a behaviour names is a thing that is in the file.
  for (const [, path] of behaviours.matchAll(/<(\/Root\/[^>]+)>/g)) {
    let found = 0;
    for (const part of path.split("/").slice(4)) {
      found = layer.indexOf(`def Xform "${part}"`, found);
      assert.ok(found >= 0, `${path} exists`);
    }
  }
});

test("every size keeps the footing of the one the file opens at, so the piece does not jump when it changes", () => {
  const steps = twoSteps();
  steps[1].panels = piecePanels({ name: "Milagro", shape: milagro, sizing: stretch(milagro, sizing, { heightIn: sizing.heightIn + 6 }), picture: 0, tag: { picture: 1, aspect: 8 }, shadow: null });
  for (const start of [0, 1]) {
    const layer = layerOf(buildSteppedUsdz(pictures, steps, start, "wall"));
    const foot = (group: string) => Math.max(...rows(layer, group, "point3f[] points").map((point) => point[2]));
    const top = (group: string) => Math.min(...rows(layer, group, "point3f[] points").map((point) => point[2]));
    close(foot("Choice_1"), foot("Choice_0")); // the feet stay where they were
    close(top("Choice_0") - top("Choice_1"), metres(6)); // and it grows upwards
    // The size it opens at is the one centred where the phone is aimed: its foot is half its own height, tag included, below that point.
    const opening = extent(steps[start].panels);
    close(foot(`Choice_${start}`), metres((opening.top - opening.bottom) / 2));
  }
});

test("what cannot be built is refused", () => {
  assert.throws(() => buildUsdz({ panels: [], pictures }, "wall"), RangeError);
  assert.throws(() => buildUsdz({ panels: onWall, pictures: [pictures[0]] }, "wall"), RangeError); // the tag's picture is missing
  assert.throws(() => buildSteppedUsdz(pictures, twoSteps(), 5, "wall"), RangeError);
  const astray = twoSteps();
  astray[0].buttons[0].to = 9;
  assert.throws(() => buildSteppedUsdz(pictures, astray, 0, "wall"), RangeError);
});
