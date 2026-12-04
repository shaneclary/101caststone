# Wall preview: where its pictures and files come from

The wall preview is the page at `/on-your-wall`. There are two ways in:

- **Live, in the room.** A visitor types their firebox opening's width, the piece is sized to it,
  and their phone's AR shows it at that size on their own wall. No photo.
- **On a photo.** A visitor adds a photo of their wall, marks one length they know, places a piece
  on it, stretches it, and reads off a rough size. The live view opens from there too.

Either way they can send the result with an inquiry.

| Part | Where |
| --- | --- |
| The page and its steps | `src/app/on-your-wall/page.tsx`, `src/components/wall/WallPreview.tsx` |
| Scale, sizing and stretching (tested) | `src/lib/wall-preview.ts` |
| Painting the photo, piece and sizes | `src/components/wall/draw.ts` |
| The pieces that can be placed | `src/data/wall-pieces.ts` |
| Hand-off to the inquiry form (tested) | `src/lib/wall-handoff.ts`, read in `src/components/InquiryForm.tsx` |
| What stands at the wall in the live view, in inches (tested) | `src/lib/wall-scene.ts` |
| That, written as a 3D file for Android and computers (tested) | `src/lib/wall-glb.ts` |
| That, written as a 3D file for iPhone and iPad (tested) | `src/lib/wall-usdz.ts` |
| The live view's pictures: cut-out, shadow, size tag, buttons | `src/components/wall/pictures.ts` |
| The live view | `src/components/wall/LiveView.tsx` |
| Checking an iPhone file with Pixar's USD library | `scripts/wall/check-usdz.py` |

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
| Pacifica | `public/images/products/pacifica/card.jpg` | `specs/pacifica.json` |
| Royal Acanthus | `public/images/products/royal-acanthus/06.jpg` | `specs/royal-acanthus.json` |
| Tangled | `public/images/products/tangled/01.jpg` | `specs/tangled.json` |

What counts as the opening: the firebox itself, where the photo shows black. Stone facing between
the legs and the firebox stays in the picture, as it is in the photo.

### Mantels without a cut-out, and why

Every catalogue photo of these was looked at (December 2026). None gives a clean front view.

| Piece | What the photos have | What would do |
| --- | --- | --- |
| Cambridge | `02.jpg` is front-on but hazy and dim; the rest are angled or have furniture in front | one clear front-on photo |
| Chateau | no photo at all | any photo |
| Genoa | `01.jpg` is angled and the stone is blotched (fresh install); `02.jpg` is hazy | one clear front-on photo |
| Heritage | `02.jpg` is front-on but blurred, with a strong yellow cast and a dark right side | one clear front-on photo |
| Provence | `02.jpg` is close to front-on, but taken off-centre: the two legs come out different shapes | one photo from dead centre |
| Santa Barbara | both photos are angled, with stools and ornaments in front | one clear front-on photo |

A photo that works: taken from straight in front at about the height of the shelf, the whole piece
in view with a little wall around it, nothing standing in front of it or on the shelf, in even
daylight. The staff portal takes photos of a piece from a phone; that is the place to add them.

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
   moulding return. The part left to stretch must lie inside the opening, and should fall on
   something plain: a carved bracket stretched to twice its height looks wrong, a plinth does not.
   Add the entry to `src/data/wall-pieces.ts`.
7. `npm test` (`src/data/wall-pieces.test.ts` holds every piece to its picture's size and to the
   rule above), then the browser checks (`docs/BACKEND.md` has the commands).

Needs Python 3 with OpenCV (`cv2`), NumPy and Pillow, and the project's own `sharp`.

A photo taken at an angle, or with the piece partly hidden, does not give a usable cut-out. Use the
size outline for those pieces until a better photo exists.

## The sample wall (`public/images/wall/sample-wall.jpg`)

`node scripts/wall/sample-wall.mjs` draws it: an illustration at 20 pixels to the inch, with a
36 × 30 in firebox opening and a sheet of letter paper. It lets a visitor try the tool without a
photo, and it gives the browser checks known answers (a 36 in opening puts the Milagro at 57.5 in
wide). `src/data/wall-pieces.ts` repeats its numbers.

## The live view

The piece in the camera is a flat picture at the size on screen: the cut-out, a soft shadow on the
wall behind it, and a size tag above it. `src/lib/wall-scene.ts` describes those as panels measured
in inches. Stretching moves the corners of a 4 × 4 grid over the one picture, the same nine-part rule
the page uses, so legs and mouldings keep their size in the camera too.

The two kinds of phone need different files and are handled differently:

| | iPhone and iPad | Android |
| --- | --- | --- |
| AR | Apple's AR Quick Look, outside the page | Chrome's WebXR, in the page |
| File | `.usdz`, written by `wall-usdz.ts` | `.glb`, written by `wall-glb.ts` |
| Opened by | a link marked `rel="ar"` | Google's `<model-viewer>` |
| Changing size in the camera | buttons that are part of the file | page buttons laid over the camera |

Safari has no AR of its own, and a page hears nothing back from Quick Look. So an iPhone's file
carries everything: which surface to look for, the true size (`#allowsContentScaling=0` on the link
stops pinching from changing it), and in the second kind of file, the sizes to step between.

**Why Quick Look and not an AR engine that runs in Safari.** Quick Look uses the phone's own
tracking, which finds walls and measures in true inches. 8th Wall's engine, the strongest that runs
inside Safari and free to use since 2026, tracks horizontal surfaces only (its own forum says so),
which is no use for a piece that hangs on a wall. Variant Launch brings Chrome-style AR to iPhones
through an App Clip; it is a paid service, and worth a look only if page buttons over the camera on
iPhone ever matter more than its cost.

### Wall or floor

The visitor chooses. The wall is the default.

- **Wall.** The file asks for a vertical surface (`preliminary:planeAnchoring:alignment =
  "vertical"`; `ar-placement="wall"` on Android).
- **Floor.** It asks for a horizontal one and the piece stands upright on it, without the shadow.

On a wall, Quick Look lays the model's ground plane against the wall and points the model's up axis
out of it. So for a wall the piece is written lying on its back: face to +Y, top towards -Z. This
follows ARKit's convention for a wall (the surface's normal is its Y axis) and matches two other
projects that write the same thing: google/model-viewer pull request 4030 and GabrielGayle/strata
pull request 186. `<model-viewer>` 4.4.0 itself cannot ask Quick Look for a wall, which is why the
iPhone file is written here and the viewer is not used on iPhones at all.

**This orientation has not been seen on a real iPhone by whoever wrote it.** If a piece ever comes
up sticking out of the wall like a shelf, or upside down, the fix is the `place` mapping for
`"wall"` in `wall-usdz.ts`; its tests state the mapping.

### Size buttons inside Apple's viewer

"Open with size buttons" hands over one file holding 35 sizes of the piece (7 widths × 5 heights,
2 in apart, the chosen size in the middle). Four picture buttons hang above the piece. Each is wired
with Quick Look's tap behaviours (`Preliminary_Behavior`: on tap, hide this size, show that one), and
a behaviour that runs as the scene opens hides every size but the first. The wording of those
behaviours follows Needle Engine's USDZ exporter, which is used on real devices.

"Open the camera" hands over the plain file, one size and no behaviours. It is kept as its own
button so that nothing about the buttons can stop the plain view from working.

### Checking a file

`check-usdz.py` opens a `.usdz` with Pixar's USD library and reports: that it is stored and aligned
as Quick Look needs, the surface it asks for, every panel's size in inches, that each picture is
present, that every behaviour points at something that exists, and then all of USD's own validation
rules.

```
pip install --target /tmp/usd usd-core
PYTHONPATH=/tmp/usd python3 scripts/wall/check-usdz.py some.usdz
```

To get a file to check, catch what the page hands over: `scripts/qa/flows.mjs` does this in its
"live view (iPhone)" check by making a desktop browser answer as an iPhone does. The `.glb` can be
checked with Khronos's `gltf-validator`.

### On Android and computers

`<model-viewer>` shows the picture on the page, where it can be turned, and on an Android phone with
Google Play Services for AR it opens Chrome's AR at true scale (`ar-scale="fixed"`). While the camera
is on, four page buttons over it change the size 2 in at a time: the page rebuilds the file and the
viewer swaps it in place. A computer has no AR, and the page says so.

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

The browser checks prove what each phone is handed: the link, the file, its sizes, its surface. They
cannot open a camera. On a real phone, at `/on-your-wall?piece=milagro`:

1. Type an opening width, "Size it for the camera", then "Open the camera" (iPhone) or "Open the
   camera view" (Android), with "On the wall" chosen.
2. Point at a wall. The piece should lie flat against it, upright, and slide along it under a finger.
3. Measure its width on the wall with a tape. It should match the size on the page to within an
   inch or two.
4. Check that the opening shows the wall through it, and that the size tag can be read.
5. iPhone: go back, "Open with size buttons", and tap Wider, Narrower, Taller and Shorter above the
   piece. One size should show at a time, and the tag should follow.
6. Android: with the camera on, the same four buttons are at the bottom of the screen.
7. "On the floor": the piece should stand upright on the ground.
