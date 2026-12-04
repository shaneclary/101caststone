"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { OUTLINE, OUTLINE_ID, SAMPLE_WALL, WALL_PIECES, wallPiece } from "@/data/wall-pieces";
import { WALL_HANDOFF_KEY, type WallHandoff } from "@/lib/wall-handoff";
import {
  MIN_REFERENCE_PX,
  describeSize,
  distance,
  giveOrTake,
  openingOf,
  pixelsPerInch,
  rescale,
  sizeToOpening,
  sizeToWidth,
  stretch,
  type Point,
  type Shape,
  type Sizing,
} from "@/lib/wall-preview";
import { drawScene, renderComposite, type Scene } from "./draw";

// The AR viewer is large; it loads only when someone asks for the live view.
const LiveView = dynamic(() => import("./LiveView"), {
  ssr: false,
  loading: () => <p className="mt-6 text-small text-clay">Preparing the live view…</p>,
});

type Step = "photo" | "scale" | "place";
type Kind = "opening" | "paper-long" | "paper-short" | "other";

const KINDS: { id: Kind; label: string; inches: string }[] = [
  { id: "opening", label: "My firebox opening, side to side", inches: "" },
  { id: "paper-long", label: "Letter paper, long side (11 in)", inches: "11" },
  { id: "paper-short", label: "Letter paper, short side (8.5 in)", inches: "8.5" },
  { id: "other", label: "Something else", inches: "" },
];

/** Phone photos are 12 megapixels and more; this is plenty for a preview and keeps dragging smooth. */
const LONGEST_SIDE = 2000;
const INCHES_PATTERN = /^\d{1,3}(\.\d{1,2})?$/;
/** How close to the photo's edge a handle's centre may sit, in screen pixels: its disc stays whole. */
const HANDLE_INSET = 16;
/** The magnifier shown while an end of the marked length is being dragged, in screen pixels. */
const LOUPE_SIZE = 104;
const LOUPE_ZOOM = 3;

const BUTTON = "btn btn-secondary";
const PRIMARY = "btn btn-primary";
const LABEL = "block text-small font-medium text-basalt";
const CONTROL =
  "mt-2 block w-full rounded border-sienna bg-ivory-50 px-4 py-3 text-[16px] text-basalt focus:border-sienna-700 focus:ring-2 focus:ring-sienna-700 focus:ring-offset-2 focus:ring-offset-ivory";
const STEPPER =
  "flex h-11 w-11 items-center justify-center rounded border border-sienna bg-ivory-50 text-[20px] leading-none text-basalt hover:border-basalt";
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), Math.max(low, high));

/** The wall drawn when there is no photo ("go straight to your room"): its size, and where its floor is. */
const PLAIN_WALL = { width: 1600, height: 1200, floor: 1100 };

function plainWall(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = PLAIN_WALL.width;
  canvas.height = PLAIN_WALL.height;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const wall = ctx.createLinearGradient(0, 0, 0, PLAIN_WALL.floor);
    wall.addColorStop(0, "#ebe5da");
    wall.addColorStop(1, "#e2dbce");
    ctx.fillStyle = wall;
    ctx.fillRect(0, 0, PLAIN_WALL.width, PLAIN_WALL.floor);
    ctx.fillStyle = "#cfc4b3";
    ctx.fillRect(0, PLAIN_WALL.floor, PLAIN_WALL.width, PLAIN_WALL.height - PLAIN_WALL.floor);
    ctx.fillStyle = "#b9ad9a";
    ctx.fillRect(0, PLAIN_WALL.floor, PLAIN_WALL.width, 4);
  }
  return canvas;
}

/**
 * Where a piece is first put (its bottom centre). `marked` is the middle of the marked firebox opening,
 * or null when something else was marked; `floor` is where the floor is on the picture, when known.
 */
function restingPlace(shape: Shape, sizing: Sizing, stands: boolean, wall: { width: number; height: number }, scale: number, marked: Point | null, floor: number | null): Point {
  if (!marked) return { x: wall.width / 2, y: wall.height * (stands ? 0.9 : 0.6) };
  // Feet on the floor when the floor is known (the sample wall, the plain wall).
  if (stands && floor !== null) return { x: marked.x, y: floor };
  // Otherwise its opening centred on the marked length, taken as the opening's mid-height.
  const hole = openingOf(shape, sizing);
  const below = hole && shape.opening ? (shape.height - shape.opening.y - shape.opening.height) * sizing.detail + hole.heightIn / 2 : sizing.heightIn / 2;
  return { x: marked.x, y: Math.min(wall.height, marked.y + below * scale) };
}

interface Photo {
  source: HTMLCanvasElement;
  width: number;
  height: number;
}

/**
 * Dragging with a finger or mouse. Reports how far the pointer has travelled since it went down, so
 * what is dragged never jumps to the fingertip, and a touch that lands off-centre still moves it true.
 */
function useDrag(onGrab: () => void, onMove: (dx: number, dy: number) => void, onRelease?: () => void) {
  const from = useRef<Point | null>(null);
  const release = () => {
    if (!from.current) return;
    from.current = null;
    onRelease?.();
  };
  return {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      event.currentTarget.setPointerCapture(event.pointerId);
      from.current = { x: event.clientX, y: event.clientY };
      onGrab();
    },
    onPointerMove(event: PointerEvent<HTMLElement>) {
      if (from.current) onMove(event.clientX - from.current.x, event.clientY - from.current.y);
    },
    onPointerUp: release,
    onPointerCancel: release,
  };
}

/** A round handle on the photo: dragged with a finger or mouse, nudged with the arrow keys. */
function Handle({
  at,
  label,
  tone = "light",
  onGrab,
  onMove,
  onRelease,
  onNudge,
  children,
}: {
  at: Point;
  label: string;
  tone?: "light" | "dark";
  onGrab: () => void;
  onMove: (dx: number, dy: number) => void;
  onRelease?: () => void;
  onNudge: (dx: number, dy: number, far: boolean) => void;
  children?: ReactNode;
}) {
  const drag = useDrag(onGrab, onMove, onRelease);
  function key(event: KeyboardEvent<HTMLButtonElement>) {
    const move = ARROWS[event.key];
    if (!move) return;
    event.preventDefault();
    onNudge(move[0], move[1], event.shiftKey);
  }
  return (
    <button
      type="button"
      aria-label={label}
      // Marks it as a handle that lies over what it sizes, on purpose (scripts/qa/layout-scan.mjs reads this).
      data-handle=""
      className="group absolute z-20 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center rounded-full focus:outline-none"
      style={{ left: at.x, top: at.y }}
      onKeyDown={key}
      {...drag}
    >
      <span
        className={`flex h-7 w-7 items-center justify-center rounded-full border-2 text-[13px] font-semibold shadow-md group-focus-visible:ring-2 group-focus-visible:ring-sienna-700 group-focus-visible:ring-offset-2 ${
          tone === "dark" ? "border-ivory-50 bg-basalt text-ivory-50" : "border-basalt bg-ivory-50 text-basalt"
        }`}
        aria-hidden="true"
      >
        {children}
      </span>
    </button>
  );
}

/** The piece itself as something to drag: an unseen button laid over it. */
function MoveArea({
  label,
  style,
  onGrab,
  onMove,
  onNudge,
}: {
  label: string;
  style: { left: number; top: number; width: number; height: number };
  onGrab: () => void;
  onMove: (dx: number, dy: number) => void;
  onNudge: (dx: number, dy: number, far: boolean) => void;
}) {
  const drag = useDrag(onGrab, onMove);
  return (
    <button
      type="button"
      aria-label={label}
      className="absolute z-10 cursor-move touch-none rounded-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sienna-700"
      style={style}
      onKeyDown={(event) => {
        const move = ARROWS[event.key];
        if (!move) return;
        event.preventDefault();
        onNudge(move[0], move[1], event.shiftKey);
      }}
      {...drag}
    />
  );
}

/** A magnified view of the photo under the point being dragged, shown above the fingertip that hides it. */
function Loupe({ photo, at, view, room }: { photo: Photo; at: Point; view: number; room: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext("2d");
    if (!element || !ctx) return;
    const density = Math.min(window.devicePixelRatio || 1, 2);
    const size = LOUPE_SIZE * density;
    element.width = size;
    element.height = size;
    ctx.fillStyle = "#2e2b28";
    ctx.fillRect(0, 0, size, size);
    // The stretch of photo shown across the magnifier, centred on the point. Beyond the photo's edge it stays dark.
    const span = LOUPE_SIZE / (view * LOUPE_ZOOM);
    const left = Math.max(0, at.x - span / 2);
    const top = Math.max(0, at.y - span / 2);
    const right = Math.min(photo.width, at.x + span / 2);
    const bottom = Math.min(photo.height, at.y + span / 2);
    const scale = size / span;
    ctx.imageSmoothingQuality = "high";
    if (right > left && bottom > top) {
      ctx.drawImage(
        photo.source,
        left,
        top,
        right - left,
        bottom - top,
        (left - (at.x - span / 2)) * scale,
        (top - (at.y - span / 2)) * scale,
        (right - left) * scale,
        (bottom - top) * scale,
      );
    }
    // Cross-hairs, open in the middle so the exact spot shows.
    const middle = size / 2;
    const gap = 5 * density;
    for (const [colour, width] of [
      ["#fbf9f6", 3 * density],
      ["#8a4b2a", 1.25 * density],
    ] as const) {
      ctx.strokeStyle = colour;
      ctx.lineWidth = width;
      ctx.beginPath();
      for (const [x1, y1, x2, y2] of [
        [middle, 0, middle, middle - gap],
        [middle, middle + gap, middle, size],
        [0, middle, middle - gap, middle],
        [middle + gap, middle, size, middle],
      ]) {
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
      }
      ctx.stroke();
    }
  }, [photo, at.x, at.y, view]);
  return (
    <canvas
      ref={canvas}
      aria-hidden="true"
      className="pointer-events-none absolute z-30 rounded-full border-2 border-ivory-50 shadow-lg"
      style={{
        width: LOUPE_SIZE,
        height: LOUPE_SIZE,
        left: clamp(at.x * view - LOUPE_SIZE / 2, 0, room - LOUPE_SIZE),
        top: at.y * view - LOUPE_SIZE - 34,
      }}
    />
  );
}

export default function WallPreview({ initialPiece }: { initialPiece?: string }) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("photo");
  const [photo, setPhoto] = useState<Photo | null>(null);
  /** Where the floor is on the photo, when that is known (the sample wall): a piece that stands is first put there. */
  const [floor, setFloor] = useState<number | null>(null);
  const [mark, setMark] = useState<{ a: Point; b: Point }>({ a: { x: 0, y: 0 }, b: { x: 0, y: 0 } });
  const [kind, setKind] = useState<Kind>("opening");
  const [inches, setInches] = useState("");
  const [pieceId, setPieceId] = useState(initialPiece === OUTLINE_ID ? OUTLINE_ID : (wallPiece(initialPiece)?.slug ?? WALL_PIECES[0].slug));
  const [sizing, setSizing] = useState<Sizing | null>(null);
  /** The piece's bottom centre on the photo: where its feet meet the floor, so growing taller grows upward. */
  const [anchor, setAnchor] = useState<Point>({ x: 0, y: 0 });
  const [cutouts, setCutouts] = useState<Record<string, HTMLImageElement>>({});
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState(false);
  /** Which end of the marked length is being dragged: the magnifier follows it. */
  const [marking, setMarking] = useState<"a" | "b" | null>(null);
  /** No photo: the piece is on a plain drawn wall, sized from a typed width, for the live view. */
  const [plain, setPlain] = useState(false);
  const [liveOpening, setLiveOpening] = useState("");
  const [liveProblem, setLiveProblem] = useState("");

  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scratch = useRef<HTMLCanvasElement | null>(null);
  /** How things stood when a drag began: every move is worked out from here. */
  const held = useRef<{ sizing: Sizing | null; anchor: Point; mark: { a: Point; b: Point } } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const piece = wallPiece(pieceId);
  const shape: Shape = piece ?? OUTLINE;
  const cutout = piece ? (cutouts[piece.slug] ?? null) : null;
  const length = INCHES_PATTERN.test(inches.trim()) ? Number(inches) : Number.NaN;
  const perInch = pixelsPerInch(mark.a, mark.b, length);

  // How large the photo is shown: as wide as the column, never taller than most of the screen.
  const view = photo && room.width > 0 ? Math.min(room.width / photo.width, room.height / photo.height) : 0;
  const shown = photo ? { width: photo.width * view, height: photo.height * view } : { width: 0, height: 0 };

  const box = useMemo(() => {
    if (!sizing || !perInch) return null;
    const width = sizing.widthIn * perInch;
    const height = sizing.heightIn * perInch;
    return { x: anchor.x - width / 2, y: anchor.y - height, width, height };
  }, [sizing, perInch, anchor]);

  const opening = sizing ? openingOf(shape, sizing) : null;
  /** The middle of the marked length, when that length is the firebox opening: a piece is first put over it. */
  const markedOpening = kind === "opening" ? { x: (mark.a.x + mark.b.x) / 2, y: (mark.a.y + mark.b.y) / 2 } : null;
  const slack = sizing ? giveOrTake(Math.max(sizing.widthIn, sizing.heightIn), distance(mark.a, mark.b) * view) : 0;

  const scene: Scene | null = useMemo(() => {
    if (!photo) return null;
    return {
      photo: photo.source,
      photoWidth: photo.width,
      photoHeight: photo.height,
      reference: step === "scale" ? { a: mark.a, b: mark.b, label: Number.isFinite(length) ? `${inches.trim()} in` : "" } : null,
      piece:
        step === "place" && sizing && box
          ? { shape, image: cutout, sizing, box, widthLabel: `${Math.round(sizing.widthIn)} in`, heightLabel: `${Math.round(sizing.heightIn)} in` }
          : null,
    };
  }, [photo, step, mark, length, inches, sizing, box, shape, cutout]);

  // On arriving at a step, its heading takes the focus and goes to the top of the screen, so the photo
  // under it is in view whole. Done here, once the step is on the page, not where the step was asked for.
  const shownStep = useRef(step);
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    // Straight to the room: the live view below opens with the step and takes the screen itself.
    if (step === "place" && plain) return;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start" });
  }, [step, plain]);

  // Room for the photo.
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const measure = () => setRoom({ width: element.clientWidth, height: Math.max(260, Math.round(window.innerHeight * 0.7)) });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [photo, step]);

  // The cut-outs, fetched once the tool is in use.
  useEffect(() => {
    if (!photo) return;
    for (const item of WALL_PIECES) {
      const image = new Image();
      image.onload = () => setCutouts((current) => (current[item.slug] ? current : { ...current, [item.slug]: image }));
      image.src = item.image;
    }
  }, [photo]);

  // Paint.
  useEffect(() => {
    const element = canvas.current;
    if (!element || !scene || view <= 0) return;
    const density = Math.min(window.devicePixelRatio || 1, 2);
    const id = requestAnimationFrame(() => {
      const width = Math.round(scene.photoWidth * view * density);
      const height = Math.round(scene.photoHeight * view * density);
      if (element.width !== width) element.width = width;
      if (element.height !== height) element.height = height;
      const ctx = element.getContext("2d");
      if (!ctx) return;
      scratch.current ??= document.createElement("canvas");
      drawScene(ctx, scene, view * density, 13 * density, scratch.current);
    });
    return () => cancelAnimationFrame(id);
  }, [scene, view]);

  const onPhoto = useCallback((point: Point): Point => (photo ? { x: clamp(point.x, 0, photo.width), y: clamp(point.y, 0, photo.height) } : point), [photo]);

  function begin(next: Step) {
    setStep(next);
    setProblem("");
    setLive(false);
    setMarking(null);
  }

  async function openPhoto(source: string, preset?: { reference: typeof SAMPLE_WALL.reference; floor: number }) {
    setBusy(true);
    setProblem("");
    try {
      const image = new Image();
      image.src = source;
      await image.decode();
      const shrink = Math.min(1, LONGEST_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
      const width = Math.round(image.naturalWidth * shrink);
      const height = Math.round(image.naturalHeight * shrink);
      const copy = document.createElement("canvas");
      copy.width = width;
      copy.height = height;
      copy.getContext("2d")?.drawImage(image, 0, 0, width, height);
      setPhoto({ source: copy, width, height });
      setPlain(false);
      if (preset) {
        const { a, b, inches: known } = preset.reference;
        setMark({ a: { x: a.x * shrink, y: a.y * shrink }, b: { x: b.x * shrink, y: b.y * shrink } });
        setKind("opening");
        setInches(String(known));
        setFloor(preset.floor * shrink);
      } else {
        // Two dots across the middle, ready to be dragged onto something.
        setMark({ a: { x: width * 0.3, y: height * 0.6 }, b: { x: width * 0.7, y: height * 0.6 } });
        setInches(KINDS.find((option) => option.id === kind)?.inches ?? "");
        setFloor(null);
      }
      setSizing(null);
      begin("scale");
    } catch {
      setProblem("That file could not be opened as a photo. Try another one.");
    } finally {
      setBusy(false);
    }
  }

  function chosen(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const url = URL.createObjectURL(file);
    void openPhoto(url).finally(() => URL.revokeObjectURL(url));
  }

  function place() {
    if (!photo) return;
    if (!Number.isFinite(length) || length <= 0) {
      setProblem("Enter the length in inches, for example 36 or 8.5.");
      document.getElementById("wall-inches")?.focus();
      return;
    }
    if (distance(mark.a, mark.b) < MIN_REFERENCE_PX || !perInch) {
      setProblem("The two dots are too close together. Drag them to the two ends of the length you know.");
      return;
    }
    // A mantel starts with its opening as wide as the firebox opening that was marked; anything else at half the photo's width.
    const first = kind === "opening" ? sizeToOpening(shape, length) : sizeToWidth(shape, (photo.width * 0.5) / perInch);
    setAnchor(restingPlace(shape, first, piece?.stands ?? true, photo, perInch, markedOpening, floor));
    setSizing(first);
    begin("place");
  }

  /** No photo: the piece sized to a typed firebox width, on a plain wall, with the live view already open. */
  function startLive() {
    const typed = liveOpening.trim();
    if (!INCHES_PATTERN.test(typed) || Number(typed) <= 0) {
      setLiveProblem("Enter your firebox opening’s width in inches, for example 36.");
      document.getElementById("wall-live-opening")?.focus();
      return;
    }
    const first = sizeToOpening(shape, Number(typed));
    // Drawn at a scale that leaves the piece room to be stretched: never more than 20 pixels to the inch.
    const scale = Math.min(20, (PLAIN_WALL.width * 0.6) / first.widthIn, (PLAIN_WALL.floor * 0.7) / first.heightIn);
    const middle = { x: PLAIN_WALL.width / 2, y: 800 };
    const half = (Number(typed) * scale) / 2;
    setPhoto({ source: plainWall(), width: PLAIN_WALL.width, height: PLAIN_WALL.height });
    setMark({ a: { x: middle.x - half, y: middle.y }, b: { x: middle.x + half, y: middle.y } });
    setKind("opening");
    setInches(typed);
    setFloor(PLAIN_WALL.floor);
    setAnchor(restingPlace(shape, first, piece?.stands ?? true, PLAIN_WALL, scale, middle, PLAIN_WALL.floor));
    setSizing(first);
    setPlain(true);
    begin("place");
    setLive(true);
  }

  function choosePiece(next: string) {
    const nextPiece = wallPiece(next);
    const nextShape: Shape = nextPiece ?? OUTLINE;
    setPieceId(next);
    setLive(false);
    if (!sizing || !photo || !perInch) return;
    const hole = openingOf(shape, sizing);
    // The same opening when both have one; an outline simply takes over the size on screen.
    const nextSizing = !nextPiece
      ? { detail: sizing.widthIn / OUTLINE.width, widthIn: sizing.widthIn, heightIn: sizing.heightIn }
      : hole && nextShape.opening
        ? sizeToOpening(nextShape, hole.widthIn)
        : sizeToWidth(nextShape, sizing.widthIn);
    setSizing(nextSizing);
    // A piece that hangs does not belong where one that stands was, and the other way round.
    const stood = piece?.stands ?? true;
    const stands = nextPiece?.stands ?? true;
    if (stood !== stands) setAnchor((current) => ({ x: current.x, y: restingPlace(nextShape, nextSizing, stands, photo, perInch, markedOpening, floor).y }));
  }

  const grab = () => {
    held.current = { sizing, anchor, mark };
  };
  const widen = (by: number) => sizing && setSizing(stretch(shape, sizing, { widthIn: sizing.widthIn + by }));
  const heighten = (by: number) => sizing && setSizing(stretch(shape, sizing, { heightIn: sizing.heightIn + by }));
  const scaleBy = (factor: number) => sizing && setSizing(rescale(shape, sizing, factor));
  const moveMark = (end: "a" | "b", to: Point) => setMark((current) => ({ ...current, [end]: onPhoto(to) }));

  function composite(maxWidth: number) {
    if (!scene || !sizing) return null;
    const what = piece ? `${piece.name}, ` : "";
    return renderComposite(scene, `${what}about ${describeSize(sizing.widthIn, sizing.heightIn)}. An estimate from a photo. 101 Cast Stone`, maxWidth);
  }

  function save() {
    composite(1600)?.toBlob(
      (blob) => {
        if (!blob) return;
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = "101-cast-stone-on-my-wall.jpg";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 10000);
      },
      "image/jpeg",
      0.88,
    );
  }

  function send() {
    if (!sizing) return;
    const handoff: WallHandoff = {
      piece: piece?.name ?? "",
      widthIn: sizing.widthIn,
      heightIn: sizing.heightIn,
      opening,
      giveOrTakeIn: plain ? 0 : slack,
      fireboxWidth: kind === "opening" && INCHES_PATTERN.test(inches.trim()) ? inches.trim() : "",
      image: composite(1280)?.toDataURL("image/jpeg", 0.8) ?? "",
    };
    try {
      sessionStorage.setItem(WALL_HANDOFF_KEY, JSON.stringify(handoff));
    } catch {
      // No room, or storage is off: the numbers still go, the picture does not.
      try {
        sessionStorage.setItem(WALL_HANDOFF_KEY, JSON.stringify({ ...handoff, image: "" }));
      } catch {
        /* the form opens without the preview */
      }
    }
    router.push(`/contact${piece ? `?product=${encodeURIComponent(piece.name)}` : ""}#inquiry`);
  }

  /** A point on the photo as a place on the screen, kept inside the picture so its handle can always be reached. */
  const screen = (point: Point): Point => ({
    x: clamp(point.x * view, HANDLE_INSET, shown.width - HANDLE_INSET),
    y: clamp(point.y * view, HANDLE_INSET, shown.height - HANDLE_INSET),
  });
  const what = piece ? `the ${piece.name}` : "the outline";

  return (
    <div>
      {step === "photo" && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section aria-labelledby="wall-live-start" className="rounded border border-ecru bg-ivory-50 p-6 sm:p-8">
            <h2 id="wall-live-start" className="text-heading">
              Live, in your room
            </h2>
            <p className="mt-3 max-w-prose text-body text-clay">
              No photo needed. Type how wide your firebox opening is; the piece is sized to it, and your phone’s camera shows it on your wall at
              that size.
            </p>
            <form
              className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-end"
              onSubmit={(event) => {
                event.preventDefault();
                startLive();
              }}
              noValidate
            >
              <div>
                <label htmlFor="wall-live-opening" className={LABEL}>
                  Firebox opening width (inches)
                </label>
                <input
                  id="wall-live-opening"
                  className={`${CONTROL} sm:w-48`}
                  inputMode="decimal"
                  autoComplete="off"
                  value={liveOpening}
                  aria-describedby={liveProblem ? "wall-live-problem" : undefined}
                  aria-invalid={liveProblem ? true : undefined}
                  onChange={(event) => {
                    setLiveOpening(event.target.value);
                    setLiveProblem("");
                  }}
                />
              </div>
              <button type="submit" className={PRIMARY}>
                Size it for the camera
              </button>
            </form>
            {liveProblem && (
              <p id="wall-live-problem" role="alert" className="mt-4 text-caption text-[#9b2c2c]">
                {liveProblem}
              </p>
            )}
          </section>

          <section aria-labelledby="wall-step" className="rounded border border-ecru bg-ivory-50 p-6 sm:p-8">
            <h2 id="wall-step" ref={heading} tabIndex={-1} className="scroll-mt-28 text-heading focus:outline-none">
              On a photo of your wall
            </h2>
            <p className="mt-3 max-w-prose text-body text-clay">
              Stand straight in front of the wall and take the picture square-on. Have one thing in it whose size you know: the firebox
              opening, or a sheet of letter paper taped to the wall. You get a rough size and a picture to send us.
            </p>
            <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              {/* One button: a phone offers its camera or its photos, a computer its files. The input itself is
                  visually hidden; its label is the button, and takes the focus ring from it. */}
              <input id="wall-file" type="file" accept="image/*" className="peer sr-only" onChange={chosen} />
              <label
                htmlFor="wall-file"
                className={`${BUTTON} cursor-pointer peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-[3px] peer-focus-visible:outline-clay`}
              >
                Add a photo of your wall
              </label>
              <button type="button" className={BUTTON} aria-disabled={busy || undefined} onClick={() => !busy && void openPhoto(SAMPLE_WALL.image, SAMPLE_WALL)}>
                Try it on a sample wall
              </button>
            </div>
            <p className="mt-4 text-caption text-clay">Your photo stays on this device unless you choose to send it to us.</p>
            {problem && (
              <p role="alert" className="mt-4 text-caption text-[#9b2c2c]">
                {problem}
              </p>
            )}
          </section>
        </div>
      )}

      {photo && step !== "photo" && (
        <>
          <h2 id="wall-step" ref={heading} tabIndex={-1} className="scroll-mt-28 text-heading focus:outline-none">
            {step === "scale" ? "2. Mark a length you know" : plain ? "Size it, then open the camera" : "3. Place it and size it"}
          </h2>
          <p className="mt-2 max-w-prose text-body text-clay">
            {step === "scale"
              ? "Drag the two dots to the ends of something you can measure, then say how long it is."
              : "Drag the piece into place. Pull the handle on its right side to make it wider, the one on top to make it taller, the corner to resize all of it."}
          </p>

          <div ref={frame} className="mt-5">
            <div className="relative mx-auto select-none" style={{ width: shown.width || undefined, height: shown.height || undefined }}>
              <div className="absolute inset-0 overflow-hidden rounded bg-ecru">
                <canvas
                  ref={canvas}
                  role="img"
                  aria-label={
                    step === "place" && sizing
                      ? `Your wall with ${what} placed on it, about ${describeSize(sizing.widthIn, sizing.heightIn)}.`
                      : "Your wall, with a line across the length you are marking."
                  }
                  className="block h-full w-full"
                />
                {step === "place" && sizing && box && perInch && view > 0 && (
                  <MoveArea
                    label={`Move ${what}. Drag it, or use the arrow keys.`}
                    style={{ left: box.x * view, top: box.y * view, width: box.width * view, height: box.height * view }}
                    onGrab={grab}
                    onMove={(dx, dy) => held.current && setAnchor(onPhoto({ x: held.current.anchor.x + dx / view, y: held.current.anchor.y + dy / view }))}
                    // An inch at a time, or half a foot with Shift.
                    onNudge={(dx, dy, far) => setAnchor((current) => onPhoto({ x: current.x + dx * perInch * (far ? 6 : 1), y: current.y + dy * perInch * (far ? 6 : 1) }))}
                  />
                )}
              </div>

              {step === "scale" &&
                view > 0 &&
                (["a", "b"] as const).map((end, index) => (
                  <Handle
                    key={end}
                    at={screen(mark[end])}
                    label={`${index === 0 ? "First" : "Second"} end of the length you know. Drag it, or use the arrow keys.`}
                    tone="dark"
                    onGrab={() => {
                      grab();
                      setMarking(end);
                    }}
                    onMove={(dx, dy) => held.current && moveMark(end, { x: held.current.mark[end].x + dx / view, y: held.current.mark[end].y + dy / view })}
                    onRelease={() => setMarking(null)}
                    // A screen pixel at a time, or ten with Shift.
                    onNudge={(dx, dy, far) => moveMark(end, { x: mark[end].x + (dx * (far ? 10 : 1)) / view, y: mark[end].y + (dy * (far ? 10 : 1)) / view })}
                  >
                    {index + 1}
                  </Handle>
                ))}
              {step === "scale" && marking && view > 0 && <Loupe photo={photo} at={mark[marking]} view={view} room={shown.width} />}

              {step === "place" && sizing && box && perInch && view > 0 && (
                <>
                  <Handle
                    at={screen({ x: box.x + box.width, y: box.y + box.height / 2 })}
                    label="Width. Drag sideways, or use the left and right arrow keys."
                    onGrab={grab}
                    // The piece widens to both sides of its centre, so the edge follows the finger.
                    onMove={(dx) =>
                      held.current?.sizing && setSizing(stretch(shape, held.current.sizing, { widthIn: held.current.sizing.widthIn + (2 * dx) / (view * perInch) }))
                    }
                    onNudge={(dx, _dy, far) => dx !== 0 && widen(dx * (far ? 6 : 1))}
                  >
                    ↔
                  </Handle>
                  <Handle
                    at={screen({ x: anchor.x, y: box.y })}
                    label="Height. Drag up or down, or use the up and down arrow keys."
                    onGrab={grab}
                    onMove={(_dx, dy) =>
                      held.current?.sizing && setSizing(stretch(shape, held.current.sizing, { heightIn: held.current.sizing.heightIn - dy / (view * perInch) }))
                    }
                    onNudge={(_dx, dy, far) => dy !== 0 && heighten(-dy * (far ? 6 : 1))}
                  >
                    ↕
                  </Handle>
                  <Handle
                    at={screen({ x: box.x + box.width, y: box.y })}
                    label="Whole piece, larger or smaller. Drag, or use the arrow keys."
                    tone="dark"
                    onGrab={grab}
                    onMove={(dx, dy) => {
                      const start = held.current?.sizing;
                      if (!start) return;
                      // From the feet to the top corner: how much longer that line is now is how much larger the piece is.
                      const corner = { x: (start.widthIn * perInch) / 2, y: -start.heightIn * perInch };
                      const reach = Math.hypot(corner.x, corner.y);
                      if (reach > 0) setSizing(rescale(shape, start, Math.hypot(corner.x + dx / view, corner.y + dy / view) / reach));
                    }}
                    onNudge={(dx, dy, far) => scaleBy(1 + (dx - dy) * (far ? 0.1 : 0.02))}
                  >
                    ⤢
                  </Handle>
                </>
              )}
            </div>
          </div>

          {step === "scale" && (
            <form
              className="mt-6 grid gap-5 sm:grid-cols-2"
              onSubmit={(event) => {
                event.preventDefault();
                place();
              }}
              noValidate
            >
              <div>
                <label htmlFor="wall-kind" className={LABEL}>
                  What did you mark?
                </label>
                <select
                  id="wall-kind"
                  className={`${CONTROL} pr-10`}
                  value={kind}
                  onChange={(event) => {
                    const next = event.target.value as Kind;
                    setKind(next);
                    setInches(KINDS.find((option) => option.id === next)?.inches ?? "");
                    setProblem("");
                  }}
                >
                  {KINDS.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="wall-inches" className={LABEL}>
                  How long is it? (inches)
                </label>
                <input
                  id="wall-inches"
                  className={CONTROL}
                  inputMode="decimal"
                  autoComplete="off"
                  value={inches}
                  aria-describedby={problem ? "wall-problem" : undefined}
                  aria-invalid={problem ? true : undefined}
                  onChange={(event) => {
                    setInches(event.target.value);
                    setProblem("");
                  }}
                />
              </div>
              {problem && (
                <p id="wall-problem" role="alert" className="text-caption text-[#9b2c2c] sm:col-span-2">
                  {problem}
                </p>
              )}
              <div className="flex flex-col gap-3 sm:col-span-2 sm:flex-row">
                <button type="submit" className={PRIMARY}>
                  Place a piece
                </button>
                <button type="button" className={BUTTON} onClick={() => begin("photo")}>
                  Use another photo
                </button>
              </div>
            </form>
          )}

          {step === "place" && sizing && (
            <div className="mt-6">
              <p id="wall-estimate" className="text-heading" aria-live="polite">
                About {describeSize(sizing.widthIn, sizing.heightIn)}
              </p>
              <p id="wall-estimate-note" className="mt-1 max-w-prose text-body text-clay">
                {opening ? `Opening about ${Math.round(opening.widthIn)} × ${Math.round(opening.heightIn)} in. ` : ""}
                {plain
                  ? "This is the size your camera will show. Measurements are verified before anything is made."
                  : `Give or take ${slack} in. This is an estimate from a photo; measurements are verified before anything is made.`}
              </p>

              <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label htmlFor="wall-piece" className={LABEL}>
                    Piece
                  </label>
                  <select id="wall-piece" className={`${CONTROL} pr-10`} value={pieceId} onChange={(event) => choosePiece(event.target.value)}>
                    {WALL_PIECES.map((item) => (
                      <option key={item.slug} value={item.slug}>
                        {item.name}
                      </option>
                    ))}
                    <option value={OUTLINE_ID}>Another piece (size outline)</option>
                  </select>
                </div>
                {(
                  [
                    ["Width", () => widen(-1), () => widen(1), `${Math.round(sizing.widthIn)} in`],
                    ["Height", () => heighten(-1), () => heighten(1), `${Math.round(sizing.heightIn)} in`],
                    ["Whole piece", () => scaleBy(1 / 1.05), () => scaleBy(1.05), ""],
                  ] as const
                ).map(([name, less, more, value]) => (
                  <div key={name} role="group" aria-label={name}>
                    <span className={LABEL}>{name}</span>
                    <div className="mt-2 flex items-center gap-3">
                      <button type="button" className={STEPPER} aria-label={`${name}: smaller`} onClick={less}>
                        −
                      </button>
                      {value && <span className="min-w-[4.5rem] text-center text-body text-basalt">{value}</span>}
                      <button type="button" className={STEPPER} aria-label={`${name}: larger`} onClick={more}>
                        +
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
                <button type="button" className={PRIMARY} onClick={send}>
                  Send this to 101 Cast Stone
                </button>
                <button type="button" className={BUTTON} onClick={() => setLive(true)} aria-expanded={live}>
                  See it at true size in your room
                </button>
                <button type="button" className={BUTTON} onClick={save}>
                  Save the picture
                </button>
                {!plain && (
                  <button type="button" className={BUTTON} onClick={() => begin("scale")}>
                    Change the marked length
                  </button>
                )}
                {plain && (
                  <button type="button" className={BUTTON} onClick={() => begin("photo")}>
                    Use a photo instead
                  </button>
                )}
              </div>

              {live && (
                <LiveView
                  shape={shape}
                  image={cutout}
                  sizing={sizing}
                  name={piece?.name ?? ""}
                  stands={piece?.stands ?? true}
                  onResize={(change) => setSizing((current) => current && stretch(shape, current, change))}
                />
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
