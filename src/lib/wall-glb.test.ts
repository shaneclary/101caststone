import assert from "node:assert/strict";
import { test } from "node:test";
import { sizeToOpening, type Shape } from "./wall-preview.ts";
import { buildGlb } from "./wall-glb.ts";
import { METRES_PER_INCH, piecePanels, type Panel, type WallModel } from "./wall-scene.ts";

// The smallest PNG there is to stand in for a picture: the signature and a few bytes more.
const png = (extra: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array.from({ length: extra }, (_, i) => i + 1)]);
const milagro: Shape = { width: 853, height: 665, slice: { left: 160, right: 175, top: 195, bottom: 40 }, opening: { x: 152, y: 182, width: 534, height: 483 } };
const sizing = sizeToOpening(milagro, 36); // 57.5 in wide, 44.8 in tall

const rectangle = (name: string, widthIn: number, heightIn: number, more: Partial<Panel>): Panel => ({
  name,
  left: -widthIn / 2,
  bottom: 0,
  out: 0,
  columns: [{ at: 0, of: 0 }, { at: widthIn, of: 1 }],
  rows: [{ at: 0, of: 0 }, { at: heightIn, of: 1 }],
  picture: 0,
  alpha: "solid",
  twoSided: false,
  ...more,
});
/** The Milagro with a shadow behind and a tag above, as the live view builds it. */
const standing: WallModel = {
  panels: piecePanels({ name: "Milagro", shape: milagro, sizing, picture: 0, tag: { picture: 1, aspect: 8 }, shadow: { picture: 2, margin: 48, dropIn: 0.5 } }),
  pictures: [png(5), png(2), png(9)],
};

interface Gltf {
  asset: { version: string };
  scene: number;
  scenes: { nodes: number[] }[];
  nodes: { name: string; mesh: number }[];
  meshes: { primitives: { attributes: Record<string, number>; indices: number; material: number }[] }[];
  materials: { alphaMode?: string; alphaCutoff?: number; doubleSided?: boolean; pbrMetallicRoughness: { baseColorTexture: { index: number }; metallicFactor: number; roughnessFactor: number } }[];
  textures: { source: number; sampler: number }[];
  images: { bufferView: number; mimeType: string }[];
  accessors: { bufferView: number; componentType: number; count: number; type: string; min?: number[]; max?: number[] }[];
  bufferViews: { buffer: number; byteOffset: number; byteLength: number; target?: number }[];
  buffers: { byteLength: number }[];
}

/** Takes a .glb apart the way a loader does: 12-byte header, a JSON chunk, a binary chunk. */
function read(file: Uint8Array) {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  assert.equal(view.getUint32(0, true), 0x46546c67, "starts with glTF");
  assert.equal(view.getUint32(4, true), 2, "version 2");
  assert.equal(view.getUint32(8, true), file.byteLength, "the stated length is the file's length");
  const jsonLength = view.getUint32(12, true);
  assert.equal(view.getUint32(16, true), 0x4e4f534a, "first chunk is JSON");
  assert.equal(jsonLength % 4, 0, "JSON chunk is padded to four bytes");
  const gltf = JSON.parse(new TextDecoder().decode(file.subarray(20, 20 + jsonLength))) as Gltf;
  const binAt = 20 + jsonLength;
  const binLength = view.getUint32(binAt, true);
  assert.equal(view.getUint32(binAt + 4, true), 0x004e4942, "second chunk is binary");
  assert.equal(binLength % 4, 0, "binary chunk is padded to four bytes");
  assert.equal(binAt + 8 + binLength, file.byteLength, "nothing follows the binary chunk");
  assert.equal(gltf.buffers[0].byteLength, binLength);
  const bin = file.subarray(binAt + 8, binAt + 8 + binLength);
  const bytesOf = (index: number) => {
    const { byteOffset, byteLength } = gltf.bufferViews[index];
    assert.equal(byteOffset % 4, 0, "every block starts on a four-byte boundary");
    return bin.subarray(byteOffset, byteOffset + byteLength);
  };
  const numbers = (accessor: number) => {
    const { bufferView, componentType, count, type } = gltf.accessors[accessor];
    const bytes = bytesOf(bufferView);
    const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const per = { SCALAR: 1, VEC2: 2, VEC3: 3 }[type] ?? 0;
    const rows: number[][] = [];
    for (let row = 0; row < count; row += 1) {
      rows.push(Array.from({ length: per }, (_, i) => (componentType === 5126 ? data.getFloat32((row * per + i) * 4, true) : data.getUint16((row * per + i) * 2, true))));
    }
    return rows;
  };
  const meshNamed = (name: string) => gltf.meshes[gltf.nodes.find((node) => node.name === name)!.mesh].primitives[0];
  return { gltf, bytesOf, numbers, meshNamed };
}

const metres = (inches: number) => Math.fround(inches * METRES_PER_INCH);

test("the piece is as wide and tall as asked, in metres, standing on its foot and centred", () => {
  const { gltf, meshNamed } = read(buildGlb(standing));
  assert.equal(gltf.asset.version, "2.0");
  const bounds = gltf.accessors[meshNamed("Milagro").attributes.POSITION];
  assert.deepEqual(bounds.min, [metres(-sizing.widthIn / 2), 0, metres(0.75)]);
  assert.deepEqual(bounds.max, [metres(sizing.widthIn / 2), metres(sizing.heightIn), metres(0.75)]);
  // 36 in of opening makes it 57.5 in overall: 1.4606 m. The phone shows it at that size.
  assert.ok(Math.abs(bounds.max![0] - bounds.min![0] - 1.4606) < 1e-4);
});

test("the stated corners are the stored corners (a loader rejects a file whose bounds lie)", () => {
  const { gltf, numbers } = read(buildGlb(standing));
  for (const item of gltf.meshes) {
    const accessor = item.primitives[0].attributes.POSITION;
    const rows = numbers(accessor);
    for (const axis of [0, 1, 2]) {
      assert.equal(Math.min(...rows.map((row) => row[axis])), gltf.accessors[accessor].min![axis]);
      assert.equal(Math.max(...rows.map((row) => row[axis])), gltf.accessors[accessor].max![axis]);
    }
  }
});

test("shadow, piece and tag are three things, in that order from the wall outwards and upwards", () => {
  const { gltf, meshNamed } = read(buildGlb(standing));
  assert.deepEqual(gltf.scenes[gltf.scene].nodes, [0, 1, 2]);
  assert.deepEqual(gltf.nodes.map((node) => node.name), ["Shadow", "Milagro", "Size"]);
  const z = (name: string) => gltf.accessors[meshNamed(name).attributes.POSITION].min![2];
  assert.ok(z("Shadow") > 0 && z("Shadow") < z("Milagro"));
  const tag = gltf.accessors[meshNamed("Size").attributes.POSITION];
  assert.deepEqual(tag.min, [metres(-10), metres(sizing.heightIn + 1.5), metres(0.75)]);
  assert.deepEqual(tag.max, [metres(10), metres(sizing.heightIn + 4), metres(0.75)]);
});

test("the piece is built in nine parts that share one picture: its legs' share of the picture ends where the legs do", () => {
  const { numbers, meshNamed } = read(buildGlb(standing));
  const { attributes, indices } = meshNamed("Milagro");
  const at = numbers(attributes.POSITION);
  const uv = numbers(attributes.TEXCOORD_0);
  // Sixteen corners a side, front and back; nine rectangles of two triangles, front and back.
  assert.equal(at.length, 32);
  assert.equal(numbers(indices).length, 9 * 2 * 3 * 2);
  // The second corner along the top is where the left leg ends: 160 of the picture's 853 pixels across.
  assert.ok(Math.abs(uv[1][0] - 160 / 853) < 1e-6);
  assert.ok(Math.abs(at[1][0] - metres(-sizing.widthIn / 2 + 160 * sizing.detail)) < 1e-6);
  assert.deepEqual(uv[0], [0, 0]);
  assert.deepEqual(uv[15], [1, 1]);
});

test("every face is wound to face the way its normal says, so the front shows from the front", () => {
  const { gltf, numbers } = read(buildGlb(standing));
  for (const item of gltf.meshes) {
    const { attributes, indices } = item.primitives[0];
    const at = numbers(attributes.POSITION);
    const normal = numbers(attributes.NORMAL);
    const corners = numbers(indices).flat();
    assert.equal(corners.length % 3, 0);
    for (let i = 0; i < corners.length; i += 3) {
      const [a, b, c] = [at[corners[i]], at[corners[i + 1]], at[corners[i + 2]]];
      // z of (b - a) × (c - a): positive when the triangle is counter-clockwise seen from the front.
      const facing = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      assert.ok(facing * normal[corners[i]][2] > 0, "triangle and normal agree");
    }
  }
});

test("the piece has a back face; the tag and the shadow do not", () => {
  const { gltf, numbers, meshNamed } = read(buildGlb(standing));
  const facing = (name: string) => new Set(numbers(meshNamed(name).attributes.NORMAL).map((normal) => normal[2]));
  assert.deepEqual(facing("Milagro"), new Set([1, -1]));
  assert.deepEqual(facing("Size"), new Set([1]));
  assert.deepEqual(facing("Shadow"), new Set([1]));
  // Faces are single-sided by construction: the iPhone's file format has no double-sided material.
  assert.ok(gltf.materials.every((material) => material.doubleSided === undefined));
});

test("each picture is carried whole and once; a cut-out is cut, a shadow fades, a tag is solid", () => {
  const { gltf, bytesOf, meshNamed } = read(buildGlb(standing));
  assert.equal(gltf.images.length, 3);
  standing.pictures.forEach((picture, index) => {
    assert.equal(gltf.images[index].mimeType, "image/png");
    assert.deepEqual(Array.from(bytesOf(gltf.images[index].bufferView)), Array.from(picture));
  });
  const material = (name: string) => gltf.materials[meshNamed(name).material];
  const shows = (name: string) => gltf.textures[material(name).pbrMetallicRoughness.baseColorTexture.index].source;
  assert.deepEqual([shows("Milagro"), shows("Size"), shows("Shadow")], [0, 1, 2]);
  assert.deepEqual([material("Milagro").alphaMode, material("Milagro").alphaCutoff], ["MASK", 0.5]);
  assert.equal(material("Shadow").alphaMode, "BLEND");
  assert.equal(material("Size").alphaMode, undefined);
  // Matte stone, not metal: the room's light falls on it plainly.
  assert.ok(gltf.materials.every((item) => item.pbrMetallicRoughness.metallicFactor === 0 && item.pbrMetallicRoughness.roughnessFactor === 1));
});

test("two panels may show the same picture without it being stored twice", () => {
  const { gltf } = read(buildGlb({ panels: [rectangle("A", 10, 10, {}), rectangle("B", 10, 10, { bottom: 12 })], pictures: [png(4)] }));
  assert.equal(gltf.images.length, 1);
  assert.equal(gltf.meshes.length, 2);
});

test("sizes that cannot be built, and pictures that are not PNGs, are refused", () => {
  assert.throws(() => buildGlb({ panels: [], pictures: [png(1)] }), RangeError);
  assert.throws(() => buildGlb({ panels: [rectangle("A", 0, 10, {})], pictures: [png(1)] }), RangeError);
  assert.throws(() => buildGlb({ panels: [rectangle("A", 10, Number.NaN, {})], pictures: [png(1)] }), RangeError);
  assert.throws(() => buildGlb({ panels: [rectangle("A", 10, 10, {})], pictures: [new Uint8Array([0xff, 0xd8, 0xff, 0xe0])] }), TypeError);
});
