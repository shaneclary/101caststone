// The live view's 3D file for an iPhone or iPad: the panels of wall-scene.ts written as a .usdz, the
// format AR Quick Look opens. Written directly so the file can say what <model-viewer>'s converter
// cannot: hang this on a wall. It can also carry several sizes of the piece with buttons to step
// between them inside the camera view. No dependencies; tested, and checked against Pixar's own USD
// library by scripts/wall/check-usdz.py.
//
// Two things about AR Quick Look shape this file:
// - On a wall it lays the model's ground (x across, z towards the viewer) against the wall and points
//   the model's up (y) out of it. So for a wall the piece is written lying on its back: its face
//   turned to +y, its top towards -z.
// - A .usdz is a zip with nothing compressed and every file's bytes starting on a 64-byte boundary.
import { METRES_PER_INCH, check, extent, mesh, type Panel, type WallModel } from "./wall-scene.ts";

/** Hung on a wall, or stood on the floor. */
export type Placement = "wall" | "floor";

/** One size of the piece, for a file that carries several. */
export interface Step {
  panels: Panel[];
  /** Buttons that hang beside it in the camera view: what to tap, and which step that leads to. */
  buttons: { panel: Panel; to: number }[];
}

const SCENE = "/Root/Scenes/Scene";

/** A number as USD text: plain decimals, no exponent, no "-0". */
function text(value: number): string {
  const fixed = value.toFixed(6).replace(/\.?0+$/, "");
  return fixed === "-0" ? "0" : fixed;
}

/** A name USD accepts: letters, digits and underscores, not starting with a digit. */
function safe(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9_]/g, "_");
  return /^[A-Za-z_]/.test(cleaned) ? cleaned : `_${cleaned}`;
}

const material = (panel: Panel) => `Picture_${panel.picture}_${panel.alpha}`;

/** One panel as a mesh under its own transform, bound to its material. `place` turns wall inches into the file's metres. */
function panelText(panel: Panel, name: string, placement: Placement, place: (x: number, y: number, z: number) => [number, number, number], tabs: string): string {
  const { corners, triangles } = mesh(panel);
  const front = placement === "wall" ? [0, 1, 0] : [0, 0, 1];
  const points = corners.map((corner) => place(corner.x, corner.y, corner.z));
  const indices = [...triangles];
  const allPoints = [...points];
  const normals = corners.map(() => front);
  const st = corners.map((corner) => [corner.u, 1 - corner.v]); // USD measures a picture up from its bottom edge
  if (panel.twoSided) {
    // The back: the same corners again, facing the other way, each triangle turned over.
    allPoints.push(...points);
    normals.push(...corners.map(() => front.map((part) => (part === 0 ? 0 : -part))));
    st.push(...st);
    for (let at = 0; at < triangles.length; at += 3) {
      indices.push(triangles[at] + corners.length, triangles[at + 2] + corners.length, triangles[at + 1] + corners.length);
    }
  }
  const list = (rows: number[][]) => rows.map((row) => `(${row.map(text).join(", ")})`).join(", ");
  return [
    `def Xform "${name}" (`,
    `	prepend apiSchemas = ["MaterialBindingAPI"]`,
    `)`,
    `{`,
    `	rel material:binding = </Materials/${material(panel)}>`,
    ``,
    `	def Mesh "Geometry"`,
    `	{`,
    `		int[] faceVertexCounts = [${Array.from({ length: indices.length / 3 }, () => 3).join(", ")}]`,
    `		int[] faceVertexIndices = [${indices.join(", ")}]`,
    `		normal3f[] normals = [${list(normals)}] (`,
    `			interpolation = "vertex"`,
    `		)`,
    `		point3f[] points = [${list(allPoints)}]`,
    `		texCoord2f[] primvars:st = [${list(st)}] (`,
    `			interpolation = "vertex"`,
    `		)`,
    `		uniform token subdivisionScheme = "none"`,
    `	}`,
    `}`,
  ]
    .map((line) => (line ? tabs + line : line))
    .join("\n");
}

/** A matte surface showing one picture, with its transparent parts solid, cut away, or faded. */
function materialText(panel: Panel): string {
  const name = material(panel);
  const at = `</Materials/${name}`;
  return [
    `	def Material "${name}"`,
    `	{`,
    `		token outputs:surface.connect = ${at}/PreviewSurface.outputs:surface>`,
    ``,
    `		def Shader "PrimvarReader_diffuse"`,
    `		{`,
    `			uniform token info:id = "UsdPrimvarReader_float2"`,
    `			float2 inputs:fallback = (0.0, 0.0)`,
    `			string inputs:varname = "st"`,
    `			float2 outputs:result`,
    `		}`,
    ``,
    `		def Shader "Texture_diffuse"`,
    `		{`,
    `			uniform token info:id = "UsdUVTexture"`,
    `			asset inputs:file = @textures/Picture_${panel.picture}.png@`,
    `			float2 inputs:st.connect = ${at}/PrimvarReader_diffuse.outputs:result>`,
    `			float4 inputs:scale = (1, 1, 1, 1.0)`,
    `			token inputs:sourceColorSpace = "sRGB"`,
    `			token inputs:wrapS = "clamp"`,
    `			token inputs:wrapT = "clamp"`,
    `			float outputs:r`,
    `			float outputs:g`,
    `			float outputs:b`,
    `			float3 outputs:rgb`,
    `			float outputs:a`,
    `		}`,
    ``,
    `		def Shader "PreviewSurface"`,
    `		{`,
    `			uniform token info:id = "UsdPreviewSurface"`,
    `			color3f inputs:diffuseColor.connect = ${at}/Texture_diffuse.outputs:rgb>`,
    ...(panel.alpha === "solid" ? [] : [`			float inputs:opacity.connect = ${at}/Texture_diffuse.outputs:a>`]),
    ...(panel.alpha === "cutout" ? [`			float inputs:opacityThreshold = 0.5`] : []),
    `			float inputs:roughness = 1`,
    `			float inputs:metallic = 0`,
    `			int inputs:useSpecularWorkflow = 0`,
    `			token outputs:surface`,
    `		}`,
    `	}`,
  ].join("\n");
}

/** Shows or hides things at once: one of Quick Look's actions. */
function visibility(name: string, show: boolean, paths: string[], tabs: string): string {
  return [
    `def Preliminary_Action "${name}"`,
    `{`,
    `	rel affectedObjects = ${paths.length === 1 ? `<${paths[0]}>` : `[${paths.map((path) => `<${path}>`).join(", ")}]`}`,
    `	double duration = 0`,
    `	token easeType = "none"`,
    `	token info:id = "Visibility"`,
    `	token motionType = "none"`,
    `	double moveDistance = 0`,
    `	token style = "basic"`,
    `	token type = "${show ? "show" : "hide"}"`,
    `}`,
  ]
    .map((line) => tabs + line)
    .join("\n");
}

/**
 * The behaviours that make a file of several sizes work: every size but the first is hidden when the
 * scene opens, and tapping a button hides the size it hangs beside and shows the one it leads to.
 */
function behaviourText(steps: Step[], start: number, groupOf: (step: number) => string, buttonOf: (step: number, button: number) => string): string {
  const tabs = "				";
  const blocks: string[] = [];
  const others = steps.map((_, index) => index).filter((index) => index !== start);
  if (others.length > 0) {
    blocks.push(
      [
        `${tabs}def Preliminary_Behavior "Start"`,
        `${tabs}{`,
        `${tabs}	rel triggers = <Trigger>`,
        `${tabs}	rel actions = <Hide>`,
        `${tabs}	uniform bool exclusive = 0`,
        ``,
        `${tabs}	def Preliminary_Trigger "Trigger"`,
        `${tabs}	{`,
        `${tabs}		token info:id = "SceneTransition"`,
        `${tabs}		token type = "enter"`,
        `${tabs}	}`,
        ``,
        visibility("Hide", false, others.map((index) => `${SCENE}/${groupOf(index)}`), `${tabs}	`),
        `${tabs}}`,
      ].join("\n"),
    );
  }
  steps.forEach((step, index) => {
    step.buttons.forEach((button, which) => {
      blocks.push(
        [
          `${tabs}def Preliminary_Behavior "Step_${index}_${which}"`,
          `${tabs}{`,
          `${tabs}	rel triggers = <Trigger>`,
          `${tabs}	rel actions = <Swap>`,
          `${tabs}	uniform bool exclusive = 0`,
          ``,
          `${tabs}	def Preliminary_Trigger "Trigger"`,
          `${tabs}	{`,
          `${tabs}		rel affectedObjects = <${SCENE}/${groupOf(index)}/${buttonOf(index, which)}>`,
          `${tabs}		token info:id = "TapGesture"`,
          `${tabs}	}`,
          ``,
          `${tabs}	def Preliminary_Action "Swap"`,
          `${tabs}	{`,
          `${tabs}		rel actions = [<Hide>, <Show>]`,
          `${tabs}		token info:id = "Group"`,
          `${tabs}		bool loops = 0`,
          `${tabs}		int performCount = 1`,
          `${tabs}		token type = "serial"`,
          ``,
          visibility("Hide", false, [`${SCENE}/${groupOf(index)}`], `${tabs}		`),
          ``,
          visibility("Show", true, [`${SCENE}/${groupOf(button.to)}`], `${tabs}		`),
          `${tabs}	}`,
          `${tabs}}`,
        ].join("\n"),
      );
    });
  });
  return [`			def Scope "Behaviors"`, `			{`, blocks.join("\n\n"), `			}`].join("\n");
}

function scene(pictures: Uint8Array[], steps: Step[], start: number, placement: Placement): Uint8Array {
  const every = steps.flatMap((step) => [...step.panels, ...step.buttons.map((button) => button.panel)]);
  check({ panels: every, pictures });
  if (!steps[start]) throw new RangeError("The size to start at is not among the steps.");
  for (const step of steps) for (const button of step.buttons) if (!steps[button.to]) throw new RangeError("A button leads to a step that is not there.");

  // Every size is placed by the first one's measure, so the piece keeps its footing as it changes.
  const first = extent(steps[start].panels);
  const middle = (first.bottom + first.top) / 2;
  const place = (x: number, y: number, z: number): [number, number, number] =>
    placement === "wall"
      ? [x * METRES_PER_INCH, z * METRES_PER_INCH, -(y - middle) * METRES_PER_INCH]
      : [x * METRES_PER_INCH, (y - first.bottom) * METRES_PER_INCH, z * METRES_PER_INCH];

  const groupOf = (index: number) => `Choice_${index}`; // one per size carried; not "Size", which is the tag's name
  const panelName = (panel: Panel, index: number) => `${safe(panel.name)}_${index}`;
  const buttonOf = (index: number, which: number) => `Button_${which}`;
  const groups = steps.map((step, index) =>
    [
      `			def Xform "${groupOf(index)}"`,
      `			{`,
      [
        ...step.panels.map((panel, which) => panelText(panel, panelName(panel, which), placement, place, "				")),
        ...step.buttons.map((button, which) => panelText(button.panel, buttonOf(index, which), placement, place, "				")),
      ].join("\n\n"),
      `			}`,
    ].join("\n"),
  );

  const materials = new Map<string, string>();
  for (const panel of every) if (!materials.has(material(panel))) materials.set(material(panel), materialText(panel));

  const layer = [
    `#usda 1.0`,
    `(`,
    `	customLayerData = {`,
    `		string creator = "101 Cast Stone wall preview"`,
    `	}`,
    `	defaultPrim = "Root"`,
    `	metersPerUnit = 1`,
    `	upAxis = "Y"`,
    `)`,
    ``,
    `def Xform "Root"`,
    `{`,
    `	def Scope "Scenes" (`,
    `		kind = "sceneLibrary"`,
    `	)`,
    `	{`,
    `		def Xform "Scene" (`,
    `			apiSchemas = ["Preliminary_AnchoringAPI"]`,
    `			customData = {`,
    `				bool preliminary_collidesWithEnvironment = 0`,
    `				string sceneName = "Scene"`,
    `			}`,
    `			sceneName = "Scene"`,
    `		)`,
    `		{`,
    `			token preliminary:anchoring:type = "plane"`,
    `			token preliminary:planeAnchoring:alignment = "${placement === "wall" ? "vertical" : "horizontal"}"`,
    ``,
    groups.join("\n\n"),
    ...(steps.length > 1 ? [``, behaviourText(steps, start, groupOf, buttonOf)] : []),
    `		}`,
    `	}`,
    `}`,
    ``,
    `def "Materials"`,
    `{`,
    [...materials.values()].join("\n\n"),
    `}`,
    ``,
  ].join("\n");

  return zip([
    { name: "model.usda", bytes: new TextEncoder().encode(layer) },
    ...pictures.map((bytes, index) => ({ name: `textures/Picture_${index}.png`, bytes })),
  ]);
}

/** The model as a .usdz that AR Quick Look hangs on a wall or stands on the floor. */
export function buildUsdz(model: WallModel, placement: Placement): Uint8Array {
  return scene(model.pictures, [{ panels: model.panels, buttons: [] }], 0, placement);
}

/** Several sizes of the piece in one .usdz, opening at `start`; tapping a size's buttons in the camera view swaps it for another. */
export function buildSteppedUsdz(pictures: Uint8Array[], steps: Step[], start: number, placement: Placement): Uint8Array {
  return scene(pictures, steps, start, placement);
}

// ---------------------------------------------------------------------------------------------- zip

let crcTable: Uint32Array | null = null;
function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** A zip with nothing compressed and each file's bytes starting on a 64-byte boundary, as .usdz requires. */
function zip(files: { name: string; bytes: Uint8Array }[]): Uint8Array {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let offset = 0;
  const DATE = 0x0021; // 1 January 1980: the file carries no date of its own

  for (const file of files) {
    const name = encoder.encode(file.name);
    const crc = crc32(file.bytes);
    // Padding goes in the header's "extra" field, which needs four bytes of its own to exist at all.
    let extra = (64 - ((offset + 30 + name.length) % 64)) % 64;
    if (extra > 0 && extra < 4) extra += 64;
    const header = new Uint8Array(30 + name.length + extra);
    const view = new DataView(header.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true); // version needed
    view.setUint16(8, 0, true); // stored, not compressed
    view.setUint16(12, DATE, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, file.bytes.length, true);
    view.setUint32(22, file.bytes.length, true);
    view.setUint16(26, name.length, true);
    view.setUint16(28, extra, true);
    header.set(name, 30);
    if (extra > 0) {
      view.setUint16(30 + name.length, 12345, true); // an id no reader acts on (the one three.js uses for the same padding)
      view.setUint16(32 + name.length, extra - 4, true);
    }

    const entry = new Uint8Array(46 + name.length);
    const record = new DataView(entry.buffer);
    record.setUint32(0, 0x02014b50, true);
    record.setUint16(4, 20, true);
    record.setUint16(6, 20, true);
    record.setUint16(14, DATE, true);
    record.setUint32(16, crc, true);
    record.setUint32(20, file.bytes.length, true);
    record.setUint32(24, file.bytes.length, true);
    record.setUint16(28, name.length, true);
    record.setUint32(42, offset, true);
    entry.set(name, 46);
    directory.push(entry);

    parts.push(header, file.bytes);
    offset += header.length + file.bytes.length;
  }

  const directorySize = directory.reduce((sum, entry) => sum + entry.length, 0);
  const end = new Uint8Array(22);
  const tail = new DataView(end.buffer);
  tail.setUint32(0, 0x06054b50, true);
  tail.setUint16(8, files.length, true);
  tail.setUint16(10, files.length, true);
  tail.setUint32(12, directorySize, true);
  tail.setUint32(16, offset, true);

  const out = new Uint8Array(offset + directorySize + 22);
  let at = 0;
  for (const part of [...parts, ...directory, end]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
