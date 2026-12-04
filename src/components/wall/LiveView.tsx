"use client";

import { useEffect, useRef, useState } from "react";
import { buildGlb } from "@/lib/wall-model";
import { describeSize, type Shape, type Sizing } from "@/lib/wall-preview";
import { renderPiece, renderTag } from "./draw";

// Google's <model-viewer> (Apache-2.0) hands a 3D file to the phone's own AR: Quick Look on an iPhone
// or iPad, WebXR in Chrome on Android. It is served from this site and fetched on first use only
// (scripts/wall/README.md says where the file came from).
const VIEWER_SCRIPT = "/vendor/model-viewer/model-viewer-4.4.0.min.js";
/** The size tag that stands above the piece in the room, in inches. */
const TAG_HEIGHT_IN = 2.5;
const TAG_GAP_IN = 1.5;
/** How long the viewer, and then the 3D file in it, may take before the page says it could not be done. */
const PATIENCE_MS = 20000;

/** The parts of the element used here. */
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

const pngOf = (canvas: HTMLCanvasElement) =>
  new Promise<Uint8Array>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("The picture could not be encoded."));
        return;
      }
      blob.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer)), reject);
    }, "image/png");
  });

export default function LiveView({
  shape,
  image,
  sizing,
  name,
  stands,
}: {
  shape: Shape;
  /** The cut-out; null for a plain outline. */
  image: CanvasImageSource | null;
  sizing: Sizing;
  /** The design's name; empty for an outline. */
  name: string;
  stands: boolean;
}) {
  const [src, setSrc] = useState("");
  const [state, setState] = useState<"preparing" | "ready" | "failed">("preparing");
  /** Whether this device can stand it in the room: unknown until the viewer has checked. */
  const [canPlace, setCanPlace] = useState<boolean | null>(null);
  const [problem, setProblem] = useState("");
  const viewer = useRef<ModelViewer | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const size = describeSize(sizing.widthIn, sizing.heightIn);

  useEffect(() => {
    heading.current?.focus();
  }, []);

  // Build the 3D file for the piece at this size. A short pause first, so a handle being dragged
  // does not rebuild it at every step.
  useEffect(() => {
    let current = true;
    let url = "";
    setState("preparing");
    const timer = window.setTimeout(() => {
      (async () => {
        const tag = renderTag(`${size} · estimate`);
        const [picture, plate] = await Promise.all([pngOf(renderPiece(shape, image, sizing)), pngOf(tag)]);
        const file = buildGlb([
          { name: name || "Outline", widthIn: sizing.widthIn, heightIn: sizing.heightIn, bottomIn: 0, forwardIn: 0, png: picture, cutout: true, twoSided: true },
          {
            name: "Size",
            widthIn: (TAG_HEIGHT_IN * tag.width) / tag.height,
            heightIn: TAG_HEIGHT_IN,
            bottomIn: sizing.heightIn + TAG_GAP_IN,
            forwardIn: 0,
            png: plate,
            cutout: false,
            twoSided: false,
          },
        ]);
        await loadViewer();
        if (!current) return;
        url = URL.createObjectURL(new Blob([file as BlobPart], { type: "model/gltf-binary" }));
        setSrc(url);
      })().catch(() => {
        if (current) setState("failed");
      });
    }, 300);
    return () => {
      current = false;
      window.clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [shape, image, sizing, name, size]);

  // Hear from the viewer: the file is in, and whether this device has AR to open.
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
      if ((event as CustomEvent<{ status?: string }>).detail?.status === "failed") setProblem("The camera view could not start on this device.");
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

  function open() {
    setProblem("");
    // Called straight from the tap: phones only open AR in answer to one.
    viewer.current?.activateAR().catch(() => setProblem("The camera view could not start on this device."));
  }

  return (
    <section aria-labelledby="wall-live" className="mt-8 rounded border border-ecru bg-ivory-50 p-6 sm:p-8">
      <h3 id="wall-live" ref={heading} tabIndex={-1} className="scroll-mt-28 text-heading focus:outline-none">
        At true size in your room
      </h3>
      <p className="mt-3 max-w-prose text-body text-clay">
        Your phone measures the room through its camera and stands {name ? `a life-size picture of the ${name}` : "a life-size outline"} on
        your floor at the size above: {size}. Slide it up to the wall and walk around it.
      </p>
      <p className="mt-2 max-w-prose text-small text-clay">
        It is a flat picture, not a 3D model, and it is as close as your marked length and your phone’s tracking allow.
        {!stands && " A piece that hangs on the wall is shown standing at floor level."}
      </p>

      <div className="mt-5 aspect-[4/3] w-full max-w-xl overflow-hidden rounded bg-ivory-200">
        {src && (
          <model-viewer
            ref={viewer}
            src={src}
            alt={`${name ? `The ${name}` : "An outline"}, ${size}, as a flat picture you can turn.`}
            ar=""
            ar-modes="webxr quick-look"
            ar-placement="floor"
            ar-scale="fixed"
            camera-controls=""
            disable-zoom=""
            disable-pan=""
            touch-action="pan-y"
            interaction-prompt="none"
            loading="eager"
            style={{ display: "block", width: "100%", height: "100%" }}
          />
        )}
      </div>

      <div className="mt-5" aria-live="polite">
        {state === "preparing" && <p className="text-small text-clay">Preparing the life-size picture…</p>}
        {state === "ready" && canPlace === null && <p className="text-small text-clay">Checking this device…</p>}
        {state === "ready" && canPlace && (
          <button type="button" className="btn btn-primary" onClick={open}>
            Open the camera view
          </button>
        )}
        {state === "ready" && canPlace === false && (
          <p className="max-w-prose text-small text-clay">
            Standing it in the room needs a phone or tablet with AR: an iPhone or iPad, or an Android phone that supports AR in Chrome. Open
            this page there. On this device you can turn the picture above.
          </p>
        )}
      </div>
      {state === "failed" && (
        <p role="alert" className="mt-3 text-small text-[#9b2c2c]">
          The live view could not be prepared on this device. The photo above still shows the size.
        </p>
      )}
      {problem && (
        <p role="alert" className="mt-3 text-small text-[#9b2c2c]">
          {problem}
        </p>
      )}
    </section>
  );
}
