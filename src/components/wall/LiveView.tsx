"use client";

import { useEffect, useRef, useState } from "react";
import { buildGlb } from "@/lib/wall-glb";
import { describeSize, stretch, type Shape, type Sizing } from "@/lib/wall-preview";
import { PIECE_OUT_IN, piecePanels, type Panel } from "@/lib/wall-scene";
import { buildSteppedUsdz, buildUsdz, type Placement, type Step } from "@/lib/wall-usdz";
import { FRAME, FRAME_DETAIL, SHADOW_MARGIN, buttonPicture, cutoutPicture, framePicture, pngOf, shadowPicture, tagPicture } from "./pictures";

// Two roads into the phone's own AR, because the phones differ:
// - iPhone and iPad: Safari has no AR of its own. Apple's viewer, AR Quick Look, opens a .usdz file
//   from a link, and the page hears nothing back. So the file carries everything: the wall or floor to
//   look for, the true size, and (in the second kind of file) several sizes with buttons to tap.
// - Android: Chrome has AR in the page (WebXR). Google's <model-viewer> (Apache-2.0, served from this
//   site; scripts/wall/README.md) runs the session, and the size buttons are ordinary page buttons
//   laid over the camera.
const VIEWER_SCRIPT = "/vendor/model-viewer/model-viewer-4.4.0.min.js";
/** How long the viewer, and then the 3D file in it, may take before the page says it could not be done. */
const PATIENCE_MS = 20000;
/** How far below the piece its shadow hangs on the wall, in inches: the light is taken to come from above. */
const SHADOW_DROP_IN = 0.6;
/** One tap on a size button, in inches. */
const STEP_IN = 2;
/** The sizes an iPhone's file carries, as inches wider and taller than the size it opens at. */
const STEPS_WIDE = [-6, -4, -2, 0, 2, 4, 6];
const STEPS_TALL = [-4, -2, 0, 2, 4];
/** The buttons that hang above the piece in an iPhone's camera view: 9 × 4.5 in, in a row, clear of the size tag. */
const BUTTONS = [
  { name: "Narrower", words: "− Narrower", columns: -1, rows: 0, left: -19.5 },
  { name: "Wider", words: "Wider +", columns: 1, rows: 0, left: -9.5 },
  { name: "Shorter", words: "− Shorter", columns: 0, rows: -1, left: 0.5 },
  { name: "Taller", words: "Taller +", columns: 0, rows: 1, left: 10.5 },
];
const BUTTON_RISE_IN = 5.5;

const PLACES: { id: Placement; title: string; stands: string; hangs: string }[] = [
  {
    id: "wall",
    title: "On the wall",
    stands: "It clings to the wall you point at. Slide it down until it meets the floor or hearth.",
    hangs: "It clings to the wall you point at. Slide it to where it will hang.",
  },
  { id: "floor", title: "On the floor", stands: "It stands on the floor. Slide it up against the wall.", hangs: "It stands on the floor, for judging its width and height." },
];

/** The piece's own pictures, made once: its cut-out (or a frame, for an outline) and the shadow of that shape. */
interface Base {
  shape: Shape;
  framed: boolean;
  cutout: Uint8Array;
  shadow: Uint8Array;
}
interface Tag {
  png: Uint8Array;
  aspect: number;
}
/** What the file with size buttons needs beyond that: every size it carries, a tag for each, and the buttons. */
interface Stepped {
  sizes: Sizing[];
  tags: Tag[];
  buttons: Uint8Array[];
}

/** The parts of <model-viewer> used here. */
interface ModelViewer extends HTMLElement {
  readonly canActivateAR: boolean;
  activateAR(): Promise<void>;
}

let viewerLoading: Promise<void> | null = null;
function loadViewer(): Promise<void> {
  viewerLoading ??= new Promise<void>((resolve, reject) => {
    if (customElements.get("model-viewer")) {
      resolve();
      return;
    }
    const script = document.createElement("script");
    const fail = () => {
      viewerLoading = null; // so a second try can fetch it again
      script.remove();
      reject(new Error("The 3D viewer did not load."));
    };
    script.type = "module";
    script.src = VIEWER_SCRIPT;
    script.onerror = fail;
    document.head.append(script);
    // A browser too old to read the viewer reports nothing at all, so waiting has to have an end.
    const patience = window.setTimeout(fail, PATIENCE_MS);
    void customElements.whenDefined("model-viewer").then(() => {
      window.clearTimeout(patience);
      resolve();
    });
  });
  return viewerLoading;
}

/** Whether this browser hands .usdz links to AR Quick Look (iPhone and iPad). */
function hasQuickLook(): boolean {
  return Boolean(document.createElement("a").relList?.supports?.("ar"));
}

/**
 * Hands a .usdz to AR Quick Look, which opens from a link marked rel="ar" whose first child is an
 * image. Called straight from a tap. The file's size is final: pinching does not resize it.
 */
function openQuickLook(file: Uint8Array) {
  const url = URL.createObjectURL(new Blob([file as BlobPart], { type: "model/vnd.usdz+zip" }));
  const link = document.createElement("a");
  link.rel = "ar";
  link.href = `${url}#allowsContentScaling=0`;
  link.download = "on-your-wall.usdz";
  link.append(document.createElement("img"));
  link.style.display = "none";
  document.body.append(link);
  link.click();
  // Quick Look has the file long before this; then the page lets go of it.
  window.setTimeout(() => {
    link.remove();
    URL.revokeObjectURL(url);
  }, 120000);
}

/** One size of the piece as panels: a frame has its own scale, a cut-out the one it was sized at. */
function panelsOf(base: Base, name: string, sizing: Sizing, placement: Placement, pictures: { cutout: number; shadow: number; tag: number; tagAspect: number }): Panel[] {
  return piecePanels({
    name: name || "Outline",
    shape: base.shape,
    sizing: base.framed ? { detail: FRAME_DETAIL, widthIn: sizing.widthIn, heightIn: sizing.heightIn } : sizing,
    picture: pictures.cutout,
    tag: { picture: pictures.tag, aspect: pictures.tagAspect },
    // A shadow belongs on the wall behind the piece. Stood on the floor, the phone draws its own.
    shadow: placement === "wall" ? { picture: pictures.shadow, margin: SHADOW_MARGIN, dropIn: SHADOW_DROP_IN } : null,
  });
}

const tagFor = async (sizing: Sizing): Promise<Tag> => {
  const canvas = tagPicture(`${describeSize(sizing.widthIn, sizing.heightIn)} · estimate`);
  return { png: await pngOf(canvas), aspect: canvas.width / canvas.height };
};

export default function LiveView({
  shape,
  image,
  sizing,
  name,
  stands,
  onResize,
}: {
  shape: Shape;
  /** The cut-out; null for a plain outline. */
  image: HTMLImageElement | null;
  sizing: Sizing;
  /** The design's name; empty for an outline. */
  name: string;
  stands: boolean;
  /** Asked for from the size buttons laid over the camera (Android). */
  onResize: (change: { widthIn?: number; heightIn?: number }) => void;
}) {
  const [placement, setPlacement] = useState<Placement>("wall");
  /** Whether this is an iPhone or iPad (AR Quick Look); unknown until the page is in a browser. */
  const [quickLook, setQuickLook] = useState<boolean | null>(null);
  const [base, setBase] = useState<Base | null>(null);
  const [tag, setTag] = useState<Tag | null>(null);
  const [stepped, setStepped] = useState<Stepped | null>(null);
  const [src, setSrc] = useState("");
  const [state, setState] = useState<"preparing" | "ready" | "failed">("preparing");
  /** Whether this device has AR in the page (Android): unknown until the viewer has checked. */
  const [canPlace, setCanPlace] = useState<boolean | null>(null);
  const [inCamera, setInCamera] = useState(false);
  const [problem, setProblem] = useState("");
  const viewer = useRef<ModelViewer | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const size = describeSize(sizing.widthIn, sizing.heightIn);

  useEffect(() => {
    setQuickLook(hasQuickLook());
    // Opening it brings it to the top of the screen: its button is what was asked for. Two frames on, once
    // whatever else changed on the page along with it has taken its place.
    heading.current?.focus({ preventScroll: true });
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => heading.current?.scrollIntoView({ block: "start" }));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, []);

  // The piece's own pictures: once per piece.
  useEffect(() => {
    let current = true;
    setBase(null);
    const picture = image ? cutoutPicture(image) : framePicture();
    Promise.all([pngOf(picture), pngOf(shadowPicture(picture, SHADOW_MARGIN))]).then(
      ([cutout, shadow]) => current && setBase({ shape: image ? shape : FRAME, framed: !image, cutout, shadow }),
      () => current && setState("failed"),
    );
    return () => {
      current = false;
    };
  }, [image, shape]);

  // The size tag: redrawn when the words on it change.
  useEffect(() => {
    let current = true;
    tagFor(sizing).then(
      (made) => current && setTag(made),
      () => current && setState("failed"),
    );
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `size` is the tag's words; a change too small to alter them needs no new tag
  }, [size]);

  // Android and computers: the file for <model-viewer>, rebuilt when the piece, its size or its place changes.
  // A short pause first, so a handle being dragged does not rebuild it at every step.
  useEffect(() => {
    if (quickLook !== false || !base || !tag) return;
    let current = true;
    let url = "";
    const timer = window.setTimeout(() => {
      (async () => {
        const file = buildGlb({ pictures: [base.cutout, base.shadow, tag.png], panels: panelsOf(base, name, sizing, placement, { cutout: 0, shadow: 1, tag: 2, tagAspect: tag.aspect }) });
        await loadViewer();
        if (!current) return;
        url = URL.createObjectURL(new Blob([file as BlobPart], { type: "model/gltf-binary" }));
        setSrc(url);
      })().catch(() => {
        if (current) setState("failed");
      });
    }, 120);
    return () => {
      current = false;
      window.clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [quickLook, base, tag, name, sizing, placement]);

  // Hear from <model-viewer>: the file is in, whether this device has AR to open, and when the camera is on.
  useEffect(() => {
    const element = viewer.current;
    if (!element || !src) return;
    let timer = 0;
    let checks = 0;
    const settle = () => {
      // The viewer asks the browser about AR in the background; give it up to three seconds.
      if (element.canActivateAR) setCanPlace(true);
      else if ((checks += 1) < 12) timer = window.setTimeout(settle, 250);
      else setCanPlace(false);
    };
    const loaded = () => {
      window.clearTimeout(patience);
      setState("ready");
      settle();
    };
    const failed = () => {
      window.clearTimeout(patience);
      setState("failed");
    };
    // No word from the viewer either way (no 3D graphics on this device, say): stop waiting.
    const patience = window.setTimeout(failed, PATIENCE_MS);
    const status = (event: Event) => {
      const now = (event as CustomEvent<{ status?: string }>).detail?.status;
      setInCamera(now === "session-started" || now === "object-placed");
      if (now === "failed") setProblem("The camera view could not start on this device.");
    };
    element.addEventListener("load", loaded);
    element.addEventListener("error", failed);
    element.addEventListener("ar-status", status);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(patience);
      element.removeEventListener("load", loaded);
      element.removeEventListener("error", failed);
      element.removeEventListener("ar-status", status);
    };
  }, [src]);

  // iPhone and iPad: the sizes, tags and buttons for the file with size buttons, made ahead of the tap
  // that opens it (the tap itself must not wait). After a pause, so that settling on a size comes first.
  useEffect(() => {
    if (!quickLook || !base) return;
    let current = true;
    setStepped(null);
    const timer = window.setTimeout(() => {
      (async () => {
        const sizes = STEPS_TALL.flatMap((taller) => STEPS_WIDE.map((wider) => stretch(shape, sizing, { widthIn: sizing.widthIn + wider, heightIn: sizing.heightIn + taller })));
        const tags: Tag[] = [];
        // One at a time: thirty-five canvases at once is a lot to ask of a phone.
        for (const one of sizes) {
          tags.push(await tagFor(one));
          if (!current) return;
        }
        const buttons = await Promise.all(BUTTONS.map((button) => pngOf(buttonPicture(button.words))));
        if (current) setStepped({ sizes, tags, buttons });
      })().catch(() => undefined); // the plain camera view does not depend on this
    }, 700);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [quickLook, base, shape, sizing]);

  /** iPhone: one size, as chosen. */
  function openCamera() {
    if (!base || !tag) return;
    setProblem("");
    try {
      openQuickLook(buildUsdz({ pictures: [base.cutout, base.shadow, tag.png], panels: panelsOf(base, name, sizing, placement, { cutout: 0, shadow: 1, tag: 2, tagAspect: tag.aspect }) }, placement));
    } catch {
      setProblem("The camera view could not be prepared on this device.");
    }
  }

  /** iPhone: every size within reach, each with buttons that lead to its neighbours. */
  function openWithButtons() {
    if (!base || !stepped) return;
    setProblem("");
    const across = STEPS_WIDE.length;
    try {
      const steps: Step[] = stepped.sizes.map((one, index) => {
        const row = Math.floor(index / across);
        const column = index % across;
        const buttons = BUTTONS.flatMap((button, which) => {
          const toRow = row + button.rows;
          const toColumn = column + button.columns;
          if (toRow < 0 || toRow >= STEPS_TALL.length || toColumn < 0 || toColumn >= across) return [];
          const to = toRow * across + toColumn;
          // At the piece's own limit a step that way changes nothing: no button for it.
          if (stepped.sizes[to].widthIn === one.widthIn && stepped.sizes[to].heightIn === one.heightIn) return [];
          const panel: Panel = {
            name: button.name,
            left: button.left,
            bottom: one.heightIn + BUTTON_RISE_IN,
            out: PIECE_OUT_IN,
            columns: [
              { at: 0, of: 0 },
              { at: 9, of: 1 },
            ],
            rows: [
              { at: 0, of: 0 },
              { at: 4.5, of: 1 },
            ],
            picture: 2 + which,
            alpha: "solid",
            twoSided: false,
          };
          return [{ panel, to }];
        });
        return { panels: panelsOf(base, name, one, placement, { cutout: 0, shadow: 1, tag: 2 + BUTTONS.length + index, tagAspect: stepped.tags[index].aspect }), buttons };
      });
      const pictures = [base.cutout, base.shadow, ...stepped.buttons, ...stepped.tags.map((made) => made.png)];
      openQuickLook(buildSteppedUsdz(pictures, steps, STEPS_TALL.indexOf(0) * across + STEPS_WIDE.indexOf(0), placement));
    } catch {
      setProblem("The camera view with size buttons could not be prepared on this device.");
    }
  }

  /** Android: <model-viewer> starts Chrome's AR. Called straight from the tap: phones only open AR in answer to one. */
  function openViewer() {
    setProblem("");
    viewer.current?.activateAR().catch(() => setProblem("The camera view could not start on this device."));
  }

  const what = name ? `a life-size picture of the ${name}` : "a life-size outline";

  return (
    <section aria-labelledby="wall-live" className="mt-8 rounded border border-ecru bg-ivory-50 p-6 sm:p-8">
      <h3 id="wall-live" ref={heading} tabIndex={-1} className="scroll-mt-28 text-heading focus:outline-none">
        At true size in your room
      </h3>
      <p className="mt-3 max-w-prose text-body text-clay">
        Your phone measures the room through its camera and shows {what} at the size above: {size}.
      </p>
      <p className="mt-2 max-w-prose text-small text-clay">
        It is a flat picture, not a 3D model, and it is as close as your sizes and your phone’s tracking allow.
      </p>

      <fieldset className="mt-6">
        <legend className="text-small font-medium text-basalt">Where should it go?</legend>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          {PLACES.map((place) => (
            <label
              key={place.id}
              className={`flex cursor-pointer gap-3 rounded border p-4 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-clay ${
                placement === place.id ? "border-basalt bg-ivory" : "border-ecru"
              }`}
            >
              <input
                type="radio"
                name="wall-placement"
                value={place.id}
                checked={placement === place.id}
                onChange={() => setPlacement(place.id)}
                className="mt-1 h-4 w-4 shrink-0 border-sienna text-sienna-700 focus:ring-0 focus:ring-offset-0"
              />
              <span>
                <span className="block text-small font-medium text-basalt">{place.title}</span>
                <span className="mt-1 block text-caption text-clay">{stands ? place.stands : place.hangs}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {quickLook && (
        <div className="mt-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <button type="button" className="btn btn-primary" onClick={openCamera} disabled={!base || !tag}>
              Open the camera
            </button>
            <button type="button" className="btn btn-secondary" onClick={openWithButtons} disabled={!stepped}>
              Open with size buttons
            </button>
          </div>
          <p className="mt-4 max-w-prose text-small text-clay">
            {placement === "wall"
              ? "Move the phone slowly across the wall until the piece appears. Drag it with one finger; if it sits crooked, straighten it with two."
              : "Move the phone slowly across the floor until the piece appears. Drag it with one finger; turn it with two."}
          </p>
          <p className="mt-2 max-w-prose text-small text-clay" aria-live="polite">
            {stepped
              ? `With size buttons, four buttons hang above the piece: tap Wider, Narrower, Taller or Shorter to change it ${STEP_IN} in at a time without leaving the camera. Step closer to tap them. The camera cannot tell this page what you settle on, so set the same size here before you send it.`
              : "Preparing the size buttons…"}
          </p>
        </div>
      )}

      {quickLook === false && (
        <>
          <div className="mt-6 aspect-[4/3] w-full max-w-xl overflow-hidden rounded bg-ivory-200">
            {src && (
              <model-viewer
                ref={viewer}
                src={src}
                alt={`${name ? `The ${name}` : "An outline"}, ${size}, as a flat picture you can turn.`}
                ar=""
                ar-modes="webxr quick-look"
                ar-placement={placement}
                ar-scale="fixed"
                camera-controls=""
                disable-zoom=""
                disable-pan=""
                touch-action="pan-y"
                interaction-prompt="none"
                loading="eager"
                style={{ display: "block", width: "100%", height: "100%" }}
              >
                {/* Laid over the camera while Chrome's AR is running: each tap rebuilds the piece at the new size, in place. */}
                <div className={inCamera ? "absolute inset-x-0 bottom-6 flex flex-col items-center gap-3 px-4" : "hidden"}>
                  <p className="rounded bg-ivory-50 px-3 py-1 text-small font-medium text-basalt">{size}</p>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {(
                      [
                        ["− Narrower", { widthIn: sizing.widthIn - STEP_IN }],
                        ["Wider +", { widthIn: sizing.widthIn + STEP_IN }],
                        ["− Shorter", { heightIn: sizing.heightIn - STEP_IN }],
                        ["Taller +", { heightIn: sizing.heightIn + STEP_IN }],
                      ] as const
                    ).map(([words, change]) => (
                      <button key={words} type="button" className="h-12 rounded bg-ivory-50 px-4 text-small font-medium text-basalt shadow-md" onClick={() => onResize(change)}>
                        {words}
                      </button>
                    ))}
                  </div>
                </div>
              </model-viewer>
            )}
          </div>

          <div className="mt-5" aria-live="polite">
            {state === "preparing" && <p className="text-small text-clay">Preparing the life-size picture…</p>}
            {state === "ready" && canPlace === null && <p className="text-small text-clay">Checking this device…</p>}
            {state === "ready" && canPlace && (
              <>
                <button type="button" className="btn btn-primary" onClick={openViewer}>
                  Open the camera view
                </button>
                <p className="mt-4 max-w-prose text-small text-clay">
                  Move the phone slowly across the {placement === "wall" ? "wall" : "floor"} until the piece appears. Buttons over the camera
                  make it wider, narrower, taller or shorter, {STEP_IN} in at a time.
                </p>
              </>
            )}
            {state === "ready" && canPlace === false && (
              <p className="max-w-prose text-small text-clay">
                Standing it in the room needs a phone or tablet with AR: an iPhone or iPad, or an Android phone that supports AR in Chrome. Open
                this page there. On this device you can turn the picture above.
              </p>
            )}
          </div>
        </>
      )}

      {state === "failed" && (
        <p role="alert" className="mt-4 text-small text-[#9b2c2c]">
          The live view could not be prepared on this device. The picture above still shows the size.
        </p>
      )}
      {problem && (
        <p role="alert" className="mt-4 text-small text-[#9b2c2c]">
          {problem}
        </p>
      )}
    </section>
  );
}
