import assert from "node:assert/strict";
import { test } from "node:test";
import { METRES_PER_INCH, buildGlb, type Panel } from "./wall-model.ts";

// The smallest PNG there is to stand in for a picture: the signature and a few bytes more.
const png = (extra: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array.from({ length: extra }, (_, i) => i + 1)]);

const mantel: Panel = { name: "Milagro", widthIn: 64, heightIn: 51, bottomIn: 0, forwardIn: 0, png: png(5), cutout: true, twoSided: true };
const label: Panel = { name: "Size", widthIn: 20, heightIn: 2.5, bottomIn: 52, forwardIn: 0.25, png: png(2), cutout: false, twoSided: false };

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
      rows.push(
        Array.from({ length: per }, (_, i) => (componentType === 5126 ? data.getFloat32((row * per + i) * 4, true) : data.getUint16((row * per + i) * 2, true))),
      );
    }
    return rows;
  };
  return { gltf, bytesOf, numbers };
}

const inches = (value: number) => Math.fround(value * METRES_PER_INCH);

test("a panel is as wide and tall as asked, in metres, standing on the floor and centred", () => {
  const { gltf } = read(buildGlb([mantel]));
  assert.equal(gltf.asset.version, "2.0");
  const positions = gltf.accessors[gltf.meshes[0].primitives[0].attributes.POSITION];
  assert.deepEqual(positions.min, [inches(-32), 0, 0]);
  assert.deepEqual(positions.max, [inches(32), inches(51), 0]);
  // 64 in is 1.6256 m: the phone shows it at that size.
  assert.ok(Math.abs(positions.max![0] - positions.min![0] - 1.6256) < 1e-6);
});

test("the stated corners are the stored corners (a loader rejects a file whose bounds lie)", () => {
  const { gltf, numbers } = read(buildGlb([mantel, label]));
  for (const mesh of gltf.meshes) {
    const accessor = mesh.primitives[0].attributes.POSITION;
    const rows = numbers(accessor);
    for (const axis of [0, 1, 2]) {
      assert.equal(Math.min(...rows.map((row) => row[axis])), gltf.accessors[accessor].min![axis]);
      assert.equal(Math.max(...rows.map((row) => row[axis])), gltf.accessors[accessor].max![axis]);
    }
  }
});

test("a second panel sits where it is put: above the floor and in front of the wall plane", () => {
  const { gltf } = read(buildGlb([mantel, label]));
  assert.deepEqual(gltf.scenes[gltf.scene].nodes, [0, 1]);
  assert.deepEqual(
    gltf.nodes.map((node) => node.name),
    ["Milagro", "Size"],
  );
  const positions = gltf.accessors[gltf.meshes[1].primitives[0].attributes.POSITION];
  assert.deepEqual(positions.min, [inches(-10), inches(52), inches(0.25)]);
  assert.deepEqual(positions.max, [inches(10), inches(54.5), inches(0.25)]);
});

test("every face is wound to face the way its normal says, so the front shows from the front", () => {
  const { gltf, numbers } = read(buildGlb([mantel, label]));
  for (const mesh of gltf.meshes) {
    const { attributes, indices } = mesh.primitives[0];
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

test("a two-sided panel has a back face; a one-sided one does not", () => {
  const { gltf, numbers } = read(buildGlb([mantel, label]));
  const faces = gltf.meshes.map((mesh) => numbers(mesh.primitives[0].attributes.NORMAL).map((normal) => normal[2]));
  assert.deepEqual(faces[0], [1, 1, 1, 1, -1, -1, -1, -1]);
  assert.deepEqual(faces[1], [1, 1, 1, 1]);
  assert.equal(gltf.accessors[gltf.meshes[0].primitives[0].indices].count, 12);
  assert.equal(gltf.accessors[gltf.meshes[1].primitives[0].indices].count, 6);
  // Faces are single-sided by construction: the iPhone's file format has no double-sided material.
  assert.ok(gltf.materials.every((material) => material.doubleSided === undefined));
});

test("the picture's top-left corner is the panel's top-left corner", () => {
  const { gltf, numbers } = read(buildGlb([mantel]));
  const { attributes } = gltf.meshes[0].primitives[0];
  const at = numbers(attributes.POSITION);
  const uv = numbers(attributes.TEXCOORD_0);
  const topLeft = at.findIndex((corner) => corner[0] < 0 && corner[1] > 0);
  const bottomRight = at.findIndex((corner) => corner[0] > 0 && corner[1] === 0);
  assert.deepEqual(uv[topLeft], [0, 0]);
  assert.deepEqual(uv[bottomRight], [1, 1]);
});

test("each picture is carried whole, as a PNG, and a cut-out keeps its transparent parts open", () => {
  const { gltf, bytesOf } = read(buildGlb([mantel, label]));
  assert.equal(gltf.images.length, 2);
  for (const [index, panel] of [mantel, label].entries()) {
    const material = gltf.materials[gltf.meshes[index].primitives[0].material];
    const image = gltf.images[gltf.textures[material.pbrMetallicRoughness.baseColorTexture.index].source];
    assert.equal(image.mimeType, "image/png");
    assert.deepEqual(Array.from(bytesOf(image.bufferView)), Array.from(panel.png));
    // Matte stone, not metal: the room's light falls on it plainly.
    assert.equal(material.pbrMetallicRoughness.metallicFactor, 0);
    assert.equal(material.pbrMetallicRoughness.roughnessFactor, 1);
  }
  assert.equal(gltf.materials[0].alphaMode, "MASK");
  assert.equal(gltf.materials[0].alphaCutoff, 0.5);
  assert.equal(gltf.materials[1].alphaMode, undefined);
});

test("sizes that cannot be built, and pictures that are not PNGs, are refused", () => {
  assert.throws(() => buildGlb([]), RangeError);
  assert.throws(() => buildGlb([{ ...mantel, widthIn: 0 }]), RangeError);
  assert.throws(() => buildGlb([{ ...mantel, heightIn: Number.NaN }]), RangeError);
  assert.throws(() => buildGlb([{ ...mantel, bottomIn: -1 }]), RangeError);
  assert.throws(() => buildGlb([{ ...mantel, png: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]) }]), TypeError);
});
