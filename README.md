# CarveOut

A small web tool for laying out carved lettering on a real piece of wood, and
printing a measured template you can mark out from by hand.

Photograph the workpiece, magic-wand its outline, tell the app how big it actually
is, type your text, and it fits the lettering to the space the way a word processor
fits a paragraph to a page. You get a live preview of the cut under a light you can
move around, and a 1:1 printable sheet with rulers, baselines and a marking-out
schedule.

It runs entirely in your browser. No account, no upload, no server — the photo, the
fonts and the measurements never leave the machine.

---

## Running it

```bash
npm install
npm run dev
```

Then open the address it prints. To build a static copy you can host anywhere, or
just open from a folder:

```bash
npm run build && npm run preview
```

`dist/` is self-contained and uses relative paths, so it works from a subdirectory
of any static host.

| Command                    | What it does                                    |
| -------------------------- | ----------------------------------------------- |
| `npm run dev`              | Development server                              |
| `npm run build`            | Type-check and build to `dist/`                 |
| `npm run verify`           | Run the layout verification harness (see below) |
| `npm run typecheck`        | Types only                                      |
| `./scripts/fetch-fonts.sh` | Re-download the bundled lettering styles        |

---

## How you'd use it

**1 · Workpiece.** Either pick a stock shape (rectangle, rounded, oval, plaque,
shield) or upload a photo. With a photo, hit _Detect workpiece_ — it samples a ring
of pixels round the border, treats those as background and keeps everything else.
If that doesn't nail it, click the board directly; shift-click adds a region,
alt-click removes one. Tolerance, edge grow/shrink and outline smoothing are all
live, and re-run against the same click, so you can dial a selection in rather than
fight it.

**2 · Dimensions.** Type the real width and height. The traced outline is scaled so
its bounding box matches, and everything downstream is in true millimetres from
there. Switch between mm, cm and inches at any point — it's a display choice only,
so nothing drifts. Imperial shows proper fractions, to whatever denominator you
pick.

**3 · Lettering.** Type your text, pick a style, choose alignment and justification.
Letter size is either _fit to area_ — the app finds the largest size that fits — or
_set cap height_, when you want letters of a specific height and will live with the
consequences. Line spacing, letter spacing and word spacing are all adjustable, and
the readout tells you the resulting capital height and line pitch in your units.

**4 · Text area.** _Auto_ finds the largest rectangle that fits inside the outline
once your margin is held back from the edge, so lettering on a tapered or shaped
board can't overhang it. _Full width_ uses the bounding box instead, which gives you
more room if you're happy to judge the edges yourself.

**5 · Carving.** Incised or raised, V-groove / round / flat bottom, bit angle and
maximum depth. These aren't decoration — the preview's geometry is computed from
them, so a 60° V-bit really does cut deeper than a 90° one for the same stroke.

**6 · Finish and light.** Carve into the photographed timber or into procedural
wood, add paint or stain to the letters, then drag the light around — either on the
pad in the sidebar or directly on the workpiece — or set it orbiting.

**7–8 · Template and printing.** Toggle the rulers, dimensions, baselines and grid,
then print at 1:1. Anything larger than a sheet is tiled across as many pages as it
needs, with overlap bands and alignment crosshairs to butt them together.

**9 · Project.** Everything saves to the browser automatically. Export a project as
a single `.json` file (photo and any custom font embedded) and import it anywhere.

---

## The parts worth explaining

### Fitting text is done on the ink, not the advance width

The obvious way to fit text to a box is to measure advance widths, the way a word
processor does. That is wrong here, and not marginally: a Cinzel `W` reaches 0.03 em
past its advance on each side, and a Great Vibes `K` overhangs by nearly half an em.
Fitting by advance puts those serifs and swashes over the edge of the board.

So every measurement — line breaking, the size search, alignment, justification — is
done against the real ink extents of the outlines. When a line is centred, its
visible marks are centred. When a line is justified, its first and last marks land
exactly on the margins.

### Measurements are taken from the same code that draws the outline

Text is measured by running opentype's own glyph walk (`forEachGlyph`), which is the
function `getPath` uses to build the outline. Ligature substitution and GPOS kerning
are therefore accounted for identically in the numbers and in the drawing — they
cannot drift apart.

Measurement happens once, in em units, which makes width exactly proportional to
size and turns "what size fits this board?" into a binary search that costs almost
nothing.

### Glyph bounds are computed here rather than taken from the library

opentype.js's `getBoundingBox` tests for a degenerate curve with `a === 0`, an exact
floating-point comparison. Converting a TrueType quadratic to a cubic multiplies
integer coordinates by 2/3, so `a` lands on a tiny non-zero value instead of exactly
zero, the solver takes the wrong branch, and a real extremum is silently dropped.
Because the error scales with the coordinates, the same glyph reports different
bounds at different sizes and page positions.

Unifraktur Maguntia's capital `G` is a live example: its outline reaches 1.4 font
units lower than the library reports, a third of a millimetre on a 300 mm sign.
`src/lib/pathBounds.ts` solves the derivative directly with a relative epsilon.

### The carving preview is geometry, not a drop shadow

A V-bit cuts deeper the further it gets from the edge of a stroke, so depth at a
point is a function of that point's distance from the nearest edge — which is
exactly a distance transform. The preview computes the distance field (exact
Euclidean, Felzenszwalb–Huttenlocher), turns it into a depth in millimetres using
your actual bit angle, takes the gradient for surface normals, and lights it.

That is why moving the light behaves the way wood does: one wall of each groove
lights up while the opposite wall falls into shadow, and the whole thing flips as
the light swings past. Building the surface only reruns when the lettering or the
tooling changes; shading is a cheap per-pixel pass, so the light moves at frame rate.

### The magic wand is built for photographs, not flat colour

Two things matter on a real photo. First, the colour metric splits into luma and
chroma and weights luma _down_: a photo nearly always has a lighting gradient, so
brightness varies a lot within both the timber and the bench it's sitting on, and
what actually separates them is colour — bare wood is chromatic, a bench or a sheet
of paper is near-neutral. Second, multi-point detection keeps distinct reference
colours and accepts a pixel matching any of them, rather than averaging them: the
point of sampling all the way round a border is to capture a background that _isn't_
one flat colour, and the average of a bright edge and a dark corner is a mid-tone
matching neither — quite possibly matching the workpiece instead.

On a test shot with a heavy vignette, this was the difference between the selection
stopping at the edge of the board and flooding straight across it.

---

## Verification

The whole tool rests on one claim: the numbers printed on the template describe the
outline that will actually be drawn. `npm run verify` checks it.

It runs 13 fonts × 8 texts × 8 typographic settings × 4 areas, and for each case
compares the layout's own reported geometry against the bounding box of the finished,
positioned, scaled outline that `getPath` emits — so line breaking, kerning, ligature
substitution, tracking, word gaps, alignment, justification, line stepping and
vertical placement are all checked end to end, to 0.01 mm. It also asserts that
auto-fitted text never overhangs its area, that aligned edges are flush, and that
justified lines span the measure exactly.

```
28558/28558 checks passed
```

The curve-extrema solver is shared with the app rather than reimplemented in the
harness; that maths is textbook, and two copies would only drift.

---

## Things worth knowing before you cut

- **Check the calibration square.** The template carries a 50 mm (or 2 in) square in
  its title block. If it doesn't measure true on the printed sheet, your printer
  scaled the page and every number on it is wrong. This is by far the most common way
  to get a bad template.
- **Shoot the photo square-on.** The traced outline is scaled from its bounding box
  onto the dimensions you type. A photo taken at an angle gives a foreshortened
  outline, and the app has no way to know. For an accurate shape, shoot from directly
  above.
- **Fractions don't always add up on the page.** In imperial, each measurement is
  rounded to your chosen denominator independently, so a left edge plus a width may
  not equal the right edge to the last sixteenth. Choose a finer denominator, or work
  in mm, if that matters.
- **Auto text area is deliberately conservative.** On a tapered or curved board the
  largest guaranteed-safe rectangle can be noticeably smaller than the space looks.
  Reduce the margin, or switch to _Full width_, if you'd rather judge the edges by eye.

---

## Layout of the code

```
src/
  lib/
    textLayout.ts       line breaking, size fitting, alignment, justification
    pathBounds.ts       exact glyph outline bounds
    fonts.ts            lettering styles, lazy loading, custom font upload
    carveSurface.ts     depth field, surface normals, lighting, procedural timber
    distanceTransform.ts  exact Euclidean distance transform; also circular morphology
    magicWand.ts        flood selection, hole filling, component pruning
    trace.ts            Moore-neighbour contour tracing, smoothing, simplification
    textArea.ts         largest inscribed rectangle inside the outline
    template.ts         the measured 1:1 sheet, and the marking-out schedule
    print.ts            page tiling with overlap and alignment marks
    geometry.ts         polygons, stock board shapes
    units.ts            millimetres in, any unit out
    image.ts            upload handling, resampling, rasterisation
    storage.ts          IndexedDB projects, import/export
  components/           React UI
scripts/
  verify-layout.ts      the verification harness
  fetch-fonts.sh        reproduces the bundled font set
```

Built with React, TypeScript, Vite and opentype.js. No other runtime dependencies.

Bundled lettering styles are third-party open-source fonts; see
[public/fonts/LICENCES.txt](public/fonts/LICENCES.txt) for attribution and terms.
