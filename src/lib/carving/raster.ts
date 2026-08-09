import type { PathCommandLike } from '../pathBounds';
import type { Poly, Pt } from '../geometry';

/**
 * Turning a glyph outline into a solid mask.
 *
 * Everything the carving guide knows about a letter — where the trench runs, how
 * wide each stroke is, how deep the tool will end up, how tight the tightest curve
 * gets — is measured off the letter's *area*, not its outline. So the first job is
 * to fill the outline into a bitmap that the distance transform can chew on.
 *
 * Two details matter enough to justify not reaching for the canvas:
 *
 *   - Winding. A counter (the hole in an O, the eye of an e) is a contour wound the
 *     opposite way from the outside, and some faces — the joined scripts especially —
 *     overlap two strokes on purpose. Even-odd filling turns those overlaps into
 *     holes, which would invent a stroke boundary that isn't there. The non-zero
 *     rule is what the font intends and what every renderer uses.
 *   - No DOM. The same code then runs under the verification harness in Node, so the
 *     numbers printed in the guide can be checked without a browser.
 */

export interface GlyphRaster {
  w: number;
  h: number;
  /** 1 inside the letter, 0 outside. */
  mask: Uint8Array;
  /** Pixels per millimetre. */
  scale: number;
  /** Millimetre position of the centre of pixel (0, 0). */
  originX: number;
  originY: number;
}

/** Millimetres for a point given in raster pixels. */
export const pxToMm = (r: GlyphRaster, x: number, y: number): Pt => ({
  x: r.originX + x / r.scale,
  y: r.originY + y / r.scale,
});

/**
 * Flatten path commands into closed rings of straight segments.
 *
 * Curves are subdivided until a step is shorter than `stepPx`, which is fixed in
 * device pixels rather than in font units: the point of the flattening is that the
 * scan converter cannot tell the difference, and that threshold is the only one that
 * decides whether it can.
 */
export function flattenCommands(
  commands: ReadonlyArray<PathCommandLike>,
  stepPx = 0.6,
): Poly[] {
  const rings: Poly[] = [];
  let ring: Poly = [];
  let px = 0;
  let py = 0;

  const close = () => {
    if (ring.length > 2) rings.push(ring);
    ring = [];
  };

  /** Steps needed so no segment of the curve is longer than stepPx, via its hull. */
  const stepsFor = (hull: number): number =>
    Math.max(2, Math.min(96, Math.ceil(hull / Math.max(0.05, stepPx))));

  for (const c of commands) {
    switch (c.type) {
      case 'M':
        close();
        px = c.x ?? 0;
        py = c.y ?? 0;
        ring.push({ x: px, y: py });
        break;

      case 'L':
        px = c.x ?? 0;
        py = c.y ?? 0;
        ring.push({ x: px, y: py });
        break;

      case 'Q': {
        const x1 = c.x1 ?? 0;
        const y1 = c.y1 ?? 0;
        const ex = c.x ?? 0;
        const ey = c.y ?? 0;
        const hull = Math.hypot(x1 - px, y1 - py) + Math.hypot(ex - x1, ey - y1);
        const steps = stepsFor(hull);
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          const u = 1 - t;
          ring.push({
            x: u * u * px + 2 * u * t * x1 + t * t * ex,
            y: u * u * py + 2 * u * t * y1 + t * t * ey,
          });
        }
        px = ex;
        py = ey;
        break;
      }

      case 'C': {
        const x1 = c.x1 ?? 0;
        const y1 = c.y1 ?? 0;
        const x2 = c.x2 ?? 0;
        const y2 = c.y2 ?? 0;
        const ex = c.x ?? 0;
        const ey = c.y ?? 0;
        const hull =
          Math.hypot(x1 - px, y1 - py) +
          Math.hypot(x2 - x1, y2 - y1) +
          Math.hypot(ex - x2, ey - y2);
        const steps = stepsFor(hull);
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          const u = 1 - t;
          ring.push({
            x: u * u * u * px + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * ex,
            y: u * u * u * py + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * ey,
          });
        }
        px = ex;
        py = ey;
        break;
      }

      case 'Z':
        close();
        break;

      default:
        break;
    }
  }
  close();
  return rings;
}

interface Edge {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** +1 when the edge runs downward in raster space, -1 upward. */
  winding: number;
}

/**
 * Scan-convert closed rings with the non-zero winding rule.
 *
 * Sampling is at pixel centres, and a crossing is counted on the half-open span
 * [y0, y1) so a vertex shared by two edges is counted exactly once — the usual
 * guard against a one-pixel seam appearing where two contours meet.
 */
export function rasteriseRings(rings: Poly[], w: number, h: number): Uint8Array {
  const mask = new Uint8Array(w * h);
  const edges: Edge[] = [];

  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[j];
      const b = ring[i];
      if (a.y === b.y) continue;
      edges.push(
        b.y > a.y
          ? { x0: a.x, y0: a.y, x1: b.x, y1: b.y, winding: 1 }
          : { x0: b.x, y0: b.y, x1: a.x, y1: a.y, winding: -1 },
      );
    }
  }
  if (!edges.length) return mask;

  const xs: Array<{ x: number; winding: number }> = [];

  for (let y = 0; y < h; y++) {
    const cy = y + 0.5;
    xs.length = 0;
    for (const e of edges) {
      if (cy < e.y0 || cy >= e.y1) continue;
      xs.push({
        x: e.x0 + ((cy - e.y0) / (e.y1 - e.y0)) * (e.x1 - e.x0),
        winding: e.winding,
      });
    }
    if (xs.length < 2) continue;
    xs.sort((p, q) => p.x - q.x);

    let winding = 0;
    const row = y * w;
    for (let k = 0; k < xs.length - 1; k++) {
      winding += xs[k].winding;
      if (winding === 0) continue;
      const from = Math.max(0, Math.ceil(xs[k].x - 0.5));
      const to = Math.min(w - 1, Math.floor(xs[k + 1].x - 0.5));
      for (let x = from; x <= to; x++) mask[row + x] = 1;
    }
  }
  return mask;
}

export interface RasteriseOptions {
  /** Longest side of the letter's ink, in pixels. Sets the working resolution. */
  targetPx?: number;
  /** Clear pixels left around the ink, so the distance transform sees a real edge. */
  padPx?: number;
  /** Upper bound on the raster, in case a wild outline asks for something silly. */
  maxPx?: number;
}

/**
 * Rasterise an outline given in millimetres, and report the mapping back.
 *
 * The resolution is chosen from the ink rather than from the em square: a comma and
 * a capital W then get the same number of pixels across their own detail, which is
 * what keeps the stroke widths measured off the mask equally trustworthy for both.
 */
export function rasteriseOutlineMm(
  rings: Poly[],
  box: { x: number; y: number; w: number; h: number },
  opts: RasteriseOptions = {},
): GlyphRaster | null {
  const { targetPx = 320, padPx = 6, maxPx = 900 } = opts;
  const span = Math.max(box.w, box.h);
  if (!(span > 0) || !rings.length) return null;

  const scale = Math.min(targetPx / span, maxPx / span);
  const w = Math.max(3, Math.ceil(box.w * scale) + padPx * 2);
  const h = Math.max(3, Math.ceil(box.h * scale) + padPx * 2);
  const originX = box.x - padPx / scale;
  const originY = box.y - padPx / scale;

  const placed = rings.map((ring) =>
    ring.map((p) => ({ x: (p.x - originX) * scale, y: (p.y - originY) * scale })),
  );

  return { w, h, mask: rasteriseRings(placed, w, h), scale, originX, originY };
}
