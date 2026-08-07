import { decimate, simplify, smoothClosed, type Poly, area } from './geometry';

/**
 * Turn a binary selection mask into a usable outline.
 *
 * Moore-neighbour tracing walks the boundary of the region and produces a closed
 * ring of pixel centres. That ring is a staircase, so it gets a pass of Chaikin
 * smoothing to round the steps off, then Douglas-Peucker to drop it back to a
 * handful of points — enough fidelity to draw round by hand, few enough that the
 * SVG stays light and the outline reads as a shape rather than as pixels.
 */

// Moore neighbourhood in clockwise screen order (y grows downward), starting due west.
const NEIGHBOURS: Array<[number, number]> = [
  [-1, 0], // 0 W
  [-1, -1], // 1 NW
  [0, -1], // 2 N
  [1, -1], // 3 NE
  [1, 0], // 4 E
  [1, 1], // 5 SE
  [0, 1], // 6 S
  [-1, 1], // 7 SW
];

/**
 * After stepping in direction `d`, the sweep for the next pixel must resume at the
 * neighbour just past the one we backed out of. Working that out from the geometry:
 * for an axis-aligned step the backtrack cell lands at (d+6), for a diagonal step at
 * (d+5). Resuming at (d+6) in both cases is exactly right for diagonals and merely
 * re-tests one known-background cell for axis steps, so it is safe either way — and
 * critically it never skips a boundary pixel, which a naive (d+4) does.
 */
const resumeDir = (d: number) => (d + 6) % 8;

export function traceContour(mask: Uint8Array, w: number, h: number): Poly {
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : mask[y * w + x]);

  // The first set pixel in raster order is guaranteed to sit on the boundary.
  let startX = -1;
  let startY = -1;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) {
      startX = i % w;
      startY = (i / w) | 0;
      break;
    }
  }
  if (startX < 0) return [];

  const contour: Poly = [{ x: startX, y: startY }];
  let cx = startX;
  let cy = startY;
  // Everything above the start row, and everything left of it on its own row, is
  // background — so beginning the sweep due west can't miss anything.
  let searchStart = 0;
  let secondX = -1;
  let secondY = -1;

  const maxSteps = w * h * 4;
  for (let step = 0; step < maxSteps; step++) {
    let dir = -1;
    let nx = 0;
    let ny = 0;
    for (let k = 0; k < 8; k++) {
      const d = (searchStart + k) % 8;
      const tx = cx + NEIGHBOURS[d][0];
      const ty = cy + NEIGHBOURS[d][1];
      if (at(tx, ty)) {
        dir = d;
        nx = tx;
        ny = ty;
        break;
      }
    }
    if (dir < 0) break; // isolated pixel

    // Jacob's stopping criterion, expressed as an edge rather than a point: we are
    // done once we would walk the very first boundary edge a second time. Testing the
    // edge (not just "back at the start") keeps contours intact through a one-pixel
    // isthmus that legitimately passes over the start cell mid-loop.
    if (secondX >= 0 && cx === startX && cy === startY && nx === secondX && ny === secondY) break;
    if (secondX < 0) {
      secondX = nx;
      secondY = ny;
    }

    contour.push({ x: nx, y: ny });
    searchStart = resumeDir(dir);
    cx = nx;
    cy = ny;
  }

  const last = contour[contour.length - 1];
  if (contour.length > 1 && last.x === startX && last.y === startY) contour.pop();
  return contour;
}

export interface TraceOptions {
  /** Douglas-Peucker tolerance in pixels. Higher gives a cleaner, blockier outline. */
  simplifyPx: number;
  /** Chaikin passes used to knock the pixel staircase off before simplifying. */
  smoothPasses: number;
}

export interface TraceResult {
  poly: Poly;
  /** Area enclosed by the raw traced ring, in square pixels. */
  areaPx: number;
  pointCount: number;
}

export function outlineFromMask(
  mask: Uint8Array,
  w: number,
  h: number,
  opts: TraceOptions,
): TraceResult {
  const raw = traceContour(mask, w, h);
  if (raw.length < 3) return { poly: [], areaPx: 0, pointCount: 0 };

  // Thin the raster path first so smoothing has fewer, more meaningful points to chew on.
  const thinned = decimate(raw, 1.5);
  const smoothed = opts.smoothPasses > 0 ? smoothClosed(thinned, opts.smoothPasses) : thinned;
  const poly = simplify(smoothed, opts.simplifyPx);

  return { poly, areaPx: area(raw), pointCount: poly.length };
}
