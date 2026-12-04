# Wall preview: where its pictures and files come from

The wall preview is the page at `/on-your-wall`. A visitor adds a photo of their wall, marks one
length they know, places a piece on it, stretches it, and reads off a rough size. From there they can
send it with an inquiry or stand it in their room at true size through their phone's AR.

| Part | Where |
| --- | --- |
| The page and its steps | `src/app/on-your-wall/page.tsx`, `src/components/wall/WallPreview.tsx` |
| Scale, sizing and stretching (tested) | `src/lib/wall-preview.ts` |
| Painting the photo, piece and sizes | `src/components/wall/draw.ts` |
| The pieces that can be placed | `src/data/wall-pieces.ts` |
| Hand-off to the inquiry form (tested) | `src/lib/wall-handoff.ts`, read in `src/components/InquiryForm.tsx` |
| The 3D file for the live view (tested) | `src/lib/wall-model.ts` |
| The live view | `src/components/wall/LiveView.tsx` |

## How the size is worked out

1. **Scale.** The two dots mark something of known length (a firebox opening, a sheet of letter
   paper). Pixels between the dots ÷ inches = pixels per inch at the wall. This holds for things on
   the wall plane in a photo taken square-on; the page says so.
2. **First size.** If the firebox opening was marked, the piece starts with its own opening that
   wide. Otherwise it starts at half the photo's width.
3. **Stretching.** A cut-out is divided into nine parts. Legs, shelf ends and mouldings keep their
   size; the shelf and the opening lengthen. So ten inches wider is ten inches more opening.
4. **Give or take.** Two fingertip-placed dots are taken to be 6 screen pixels off between them.
   The estimate's slack is that share of the marked length, applied to the piece's longer side and
   rounded up to a whole inch.

No real-world size of any piece is stored anywhere. Mantels are made to order; the visitor's marked
length is the only source of scale.

## The cut-outs (`public/images/wall/*.webp`)

Each is a design from the catalogue, cut out of its own photo and straightened to a front view.

| Piece | Cut from | Recipe |
| --- | --- | --- |
| Milagro | `public/images/products/milagro/card.jpg` | `specs/milagro.json` |
| Contemporary Surround | `public/images/products/contemporary-surround/card.jpg` | `specs/contemporary-surround.json` |

To add a piece:

1. Choose a catalogue photo taken close to front-on, with the whole piece in view.
2. Draw a numbered grid over it to read points off:
   `python3 scripts/wall/grid.py <photo> /tmp/grid.png <x0> <y0> <x1> <y1>`
3. Write `specs/<slug>.json`:
   - `image`, `out`: the photo, and where the PNG goes.
   - `outer`: the piece's outline, clockwise, in photo pixels. `holes`: openings inside it.
   - `frame`: four corners (top-left, top-right, bottom-right, bottom-left) of a part of the piece
     that is a true rectangle. The picture is straightened so these become one.
   - `band`: how far, in pixels, the outline may move to find the real edge (5 works).
   - Optional `top` (two points along the shelf's top edge: nothing is kept above that line),
     `clear` (areas known to be background, such as a shadow beside a leg), `margin`,
     `clip_bottom` (false for a piece with no feet to square off).
4. `python3 scripts/wall/cutout.py scripts/wall/specs/<slug>.json`
   It writes the PNG and a `-preview.jpg` on a loud background. Look at the edges there.
5. Convert the PNG to WebP in `public/images/wall/`, for example:
   `node -e "require('sharp')('/tmp/wall/<slug>.png').webp({ quality: 88, alphaQuality: 100 }).toFile('public/images/wall/<slug>.webp')"`
6. Grid the cut-out itself and read off, in its pixels: the bands that must not stretch (`slice`)
   and the opening. Put each band's edge on a straight run of the profile, clear of any corner or
   moulding return. Add the entry to `src/data/wall-pieces.ts`.
7. `npm test`, then the browser checks (`docs/BACKEND.md` has the commands).

Needs Python 3 with OpenCV (`cv2`), NumPy and Pillow, and the project's own `sharp`.

A photo taken at an angle, or with the piece partly hidden, does not give a usable cut-out. Use the
size outline for those pieces until a better photo exists.

## The sample wall (`public/images/wall/sample-wall.jpg`)

`node scripts/wall/sample-wall.mjs` draws it: an illustration at 20 pixels to the inch, with a
36 × 30 in firebox opening and a sheet of letter paper. It lets a visitor try the tool without a
photo, and it gives the browser checks known answers (a 36 in opening puts the Milagro at 57.5 in
wide). `src/data/wall-pieces.ts` repeats its numbers.

## The live view

`src/lib/wall-model.ts` writes a small 3D file (`.glb`): a flat, upright picture of the piece at the
size on screen, standing on the floor, with a size tag above it. Google's `<model-viewer>` hands it
to the phone's own AR:

- **iPhone and iPad:** AR Quick Look. `<model-viewer>` converts the file to Apple's format (USDZ)
  on the phone. Quick Look has no way to report anything back to the page.
- **Android:** WebXR in Chrome, on phones with Google Play Services for AR.

It is set to true scale (`ar-scale="fixed"`) on the floor (`ar-placement="floor"`). Floor placement
is the dependable one on both systems; a piece that hangs on the wall is shown standing at floor
level, and the page says so.

The picture is flat. A real 3D model of a piece would come from a scan of it; the walk-around
videos staff record in the portal are the raw material for that.

### `public/vendor/model-viewer/`

`model-viewer-4.4.0.min.js` is `dist/model-viewer.min.js` from the npm package
`@google/model-viewer@4.4.0`, unchanged.

- Package tarball SHA-1 (as published by npm): `236f6562880e78c05afba68f1196b5b1a9673522`
- This file's SHA-256: `18b2e711035aa4705ee281530a55dc2338ff05eed3d70ae16d54105282a75ed5`
- Licence: Apache-2.0 (`LICENSE.txt` beside it). It bundles three.js (MIT) and Lit (BSD-3-Clause);
  their notices are in the file.

It is served as a file and not installed as a dependency because the npm build needs `three`
0.183 beside it, and this project's `@react-three/postprocessing` holds `three` below 0.181. The
bundled file carries its own copy and touches nothing else. It is fetched only when a visitor opens
the live view.

To update it: `npm pack @google/model-viewer@<version>`, copy `package/dist/model-viewer.min.js`
here under its versioned name, change `VIEWER_SCRIPT` in `src/components/wall/LiveView.tsx`, update
the hashes above, and run the browser checks.

### Checking on a phone

The browser checks prove the file's size and that `<model-viewer>` loads it. They cannot open a
camera. On a real phone, at `/on-your-wall`:

1. "Try it on a sample wall", "Place a piece", "See it at true size in your room", "Open the camera view".
2. Stand the piece against a wall and measure its width with a tape. It should match the size on
   the page to within an inch or two.
3. Check that the opening shows the wall through it, and that the size tag can be read.
