// The live view's 3D file for <model-viewer>: the panels of wall-scene.ts written as a .glb (glTF 2.0
// binary), in metres. <model-viewer> shows it on the page and hands it to Android's AR. Corners,
// triangles and PNGs are all it holds, so it is written directly; no dependencies, and it is tested.
import { METRES_PER_INCH, check, mesh, type WallModel } from "./wall-scene.ts";

const FLOAT = 5126;
const UNSIGNED_SHORT = 5123;
const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;

function floats(values: number[]): Uint8Array {
  const bytes = new Uint8Array(values.length * 4);
  const view = new DataView(bytes.buffer);
  values.forEach((value, index) => view.setFloat32(index * 4, value, true));
  return bytes;
}

function shorts(values: number[]): Uint8Array {
  const bytes = new Uint8Array(values.length * 2);
  const view = new DataView(bytes.buffer);
  values.forEach((value, index) => view.setUint16(index * 2, value, true));
  return bytes;
}

/** Bytes padded to a multiple of four, as the format asks. */
function padded(bytes: Uint8Array, fill: number): Uint8Array {
  const extra = (4 - (bytes.byteLength % 4)) % 4;
  if (extra === 0) return bytes;
  const out = new Uint8Array(bytes.byteLength + extra).fill(fill);
  out.set(bytes);
  return out;
}

/** The model as one .glb file: x across the wall, y up from the piece's foot, z out from the wall towards the viewer. */
export function buildGlb(model: WallModel): Uint8Array {
  check(model);

  const blocks: Uint8Array[] = [];
  let binaryLength = 0;
  const bufferViews: object[] = [];
  const accessors: object[] = [];
  const store = (bytes: Uint8Array, target?: number) => {
    bufferViews.push({ buffer: 0, byteOffset: binaryLength, byteLength: bytes.byteLength, ...(target ? { target } : {}) });
    const block = padded(bytes, 0);
    blocks.push(block);
    binaryLength += block.byteLength;
    return bufferViews.length - 1;
  };
  const accessor = (bytes: Uint8Array, target: number, componentType: number, type: string, count: number, bounds?: { min: number[]; max: number[] }) => {
    accessors.push({ bufferView: store(bytes, target), componentType, count, type, ...bounds });
    return accessors.length - 1;
  };

  // Each picture once, however many panels show it.
  const images = model.pictures.map((png) => ({ bufferView: store(png), mimeType: "image/png" }));
  const textures = images.map((_, source) => ({ sampler: 0, source }));

  const nodes: object[] = [];
  const meshes: object[] = [];
  const materials: object[] = [];

  model.panels.forEach((panel, index) => {
    const { corners, triangles } = mesh(panel);
    // Stored as 32-bit floats; the stated bounds must be those same rounded numbers.
    const places = corners.map((corner) => [corner.x, corner.y, corner.z].map((inches) => Math.fround(inches * METRES_PER_INCH)));
    const sides = panel.twoSided ? 2 : 1;
    const position = Array.from({ length: sides }, () => places.flat()).flat();
    const normal = Array.from({ length: sides }, (_, side) => corners.map(() => [0, 0, side === 0 ? 1 : -1])).flat(2);
    const uv = Array.from({ length: sides }, () => corners.flatMap((corner) => [corner.u, corner.v])).flat();
    // The back face repeats the corners and turns each triangle over.
    const order = [...triangles];
    if (panel.twoSided) {
      for (let at = 0; at < triangles.length; at += 3) {
        order.push(triangles[at] + corners.length, triangles[at + 2] + corners.length, triangles[at + 1] + corners.length);
      }
    }
    const axis = (which: number) => places.map((place) => place[which]);
    const bounds = { min: [0, 1, 2].map((which) => Math.min(...axis(which))), max: [0, 1, 2].map((which) => Math.max(...axis(which))) };

    const attributes = {
      POSITION: accessor(floats(position), ARRAY_BUFFER, FLOAT, "VEC3", sides * corners.length, bounds),
      NORMAL: accessor(floats(normal), ARRAY_BUFFER, FLOAT, "VEC3", sides * corners.length),
      TEXCOORD_0: accessor(floats(uv), ARRAY_BUFFER, FLOAT, "VEC2", sides * corners.length),
    };
    const indices = accessor(shorts(order), ELEMENT_ARRAY_BUFFER, UNSIGNED_SHORT, "SCALAR", order.length);

    materials.push({
      name: panel.name,
      // Matte, like stone: no shine, no metal.
      pbrMetallicRoughness: { baseColorTexture: { index: panel.picture }, metallicFactor: 0, roughnessFactor: 1 },
      ...(panel.alpha === "cutout" ? { alphaMode: "MASK", alphaCutoff: 0.5 } : panel.alpha === "soft" ? { alphaMode: "BLEND" } : {}),
    });
    meshes.push({ name: panel.name, primitives: [{ attributes, indices, material: index }] });
    nodes.push({ name: panel.name, mesh: index });
  });

  const json = padded(
    new TextEncoder().encode(
      JSON.stringify({
        asset: { version: "2.0", generator: "101 Cast Stone wall preview" },
        scene: 0,
        scenes: [{ nodes: nodes.map((_, index) => index) }],
        nodes,
        meshes,
        materials,
        textures,
        // Smooth when seen small or close, and no colour pulled in from the opposite edge.
        samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
        images,
        accessors,
        bufferViews,
        buffers: [{ byteLength: binaryLength }],
      }),
    ),
    0x20,
  );

  const file = new Uint8Array(12 + 8 + json.byteLength + 8 + binaryLength);
  const view = new DataView(file.buffer);
  view.setUint32(0, 0x46546c67, true); // "glTF"
  view.setUint32(4, 2, true);
  view.setUint32(8, file.byteLength, true);
  view.setUint32(12, json.byteLength, true);
  view.setUint32(16, 0x4e4f534a, true); // "JSON"
  file.set(json, 20);
  view.setUint32(20 + json.byteLength, binaryLength, true);
  view.setUint32(24 + json.byteLength, 0x004e4942, true); // "BIN"
  let at = 28 + json.byteLength;
  for (const block of blocks) {
    file.set(block, at);
    at += block.byteLength;
  }
  return file;
}
