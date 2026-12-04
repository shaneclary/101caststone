// The 3D file behind "See it at true size in your room": flat, upright pictures of a piece at real
// size, written as a .glb (glTF 2.0 binary). The phone's own AR places it by its real measurements, so
// the size chosen on the photo is the size that stands in the room. A picture needs four corners and a
// PNG, so the file is written directly; no dependencies, and it runs under `node --test`.

/** 3D files are measured in metres. */
export const METRES_PER_INCH = 0.0254;

export interface Panel {
  name: string;
  /** Overall size, in inches. */
  widthIn: number;
  heightIn: number;
  /** How far its bottom edge is above the floor, in inches. */
  bottomIn: number;
  /** How far in front of the wall plane it sits, in inches (keeps a label clear of the piece). */
  forwardIn: number;
  /** The picture: the bytes of a PNG file. Its top-left corner goes to the panel's top-left corner. */
  png: Uint8Array;
  /** Leave the picture's transparent parts open, instead of filling the rectangle. */
  cutout: boolean;
  /** Show it from behind as well (mirrored, as the back of a flat picture is). */
  twoSided: boolean;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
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

/** The panels as one .glb file: x across the wall, y up from the floor, z out from the wall towards the viewer. */
export function buildGlb(panels: Panel[]): Uint8Array {
  if (panels.length === 0) throw new RangeError("Nothing to build: no panels.");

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

  const nodes: object[] = [];
  const meshes: object[] = [];
  const materials: object[] = [];
  const textures: object[] = [];
  const images: object[] = [];

  panels.forEach((panel, index) => {
    const sizes = [panel.widthIn, panel.heightIn, panel.bottomIn, panel.forwardIn];
    if (!sizes.every(Number.isFinite) || panel.widthIn <= 0 || panel.heightIn <= 0 || panel.bottomIn < 0) {
      throw new RangeError(`Panel "${panel.name}" has a size that cannot be built.`);
    }
    if (!PNG_SIGNATURE.every((byte, at) => panel.png[at] === byte)) throw new TypeError(`Panel "${panel.name}" needs a PNG picture.`);

    // Stored as 32-bit floats; the stated bounds must be those same rounded numbers.
    const left = Math.fround((-panel.widthIn / 2) * METRES_PER_INCH);
    const right = Math.fround((panel.widthIn / 2) * METRES_PER_INCH);
    const bottom = Math.fround(panel.bottomIn * METRES_PER_INCH);
    const top = Math.fround((panel.bottomIn + panel.heightIn) * METRES_PER_INCH);
    const z = Math.fround(panel.forwardIn * METRES_PER_INCH);

    // Corners in the order top-left, top-right, bottom-left, bottom-right; the back face repeats them.
    const corners = [left, top, z, right, top, z, left, bottom, z, right, bottom, z];
    const picture = [0, 0, 1, 0, 0, 1, 1, 1];
    const sides = panel.twoSided ? 2 : 1;
    const position = Array.from({ length: sides }, () => corners).flat();
    const normal = Array.from({ length: sides }, (_, side) => Array.from({ length: 4 }, () => [0, 0, side === 0 ? 1 : -1])).flat(2);
    const uv = Array.from({ length: sides }, () => picture).flat();
    // Counter-clockwise from the side each face is seen from.
    const order = panel.twoSided ? [0, 2, 3, 0, 3, 1, 4, 7, 6, 4, 5, 7] : [0, 2, 3, 0, 3, 1];

    const attributes = {
      POSITION: accessor(floats(position), ARRAY_BUFFER, FLOAT, "VEC3", sides * 4, { min: [left, bottom, z], max: [right, top, z] }),
      NORMAL: accessor(floats(normal), ARRAY_BUFFER, FLOAT, "VEC3", sides * 4),
      TEXCOORD_0: accessor(floats(uv), ARRAY_BUFFER, FLOAT, "VEC2", sides * 4),
    };
    const indices = accessor(shorts(order), ELEMENT_ARRAY_BUFFER, UNSIGNED_SHORT, "SCALAR", order.length);

    images.push({ bufferView: store(panel.png), mimeType: "image/png" });
    textures.push({ sampler: 0, source: index });
    materials.push({
      name: panel.name,
      // Matte, like stone: no shine, no metal.
      pbrMetallicRoughness: { baseColorTexture: { index }, metallicFactor: 0, roughnessFactor: 1 },
      ...(panel.cutout ? { alphaMode: "MASK", alphaCutoff: 0.5 } : {}),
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
