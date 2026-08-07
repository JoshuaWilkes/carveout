import { bbox, centroid, type Poly, type Rect } from './geometry';

/**
 * Works out where the lettering is allowed to live.
 *
 * A word processor is handed a rectangle. A workpiece is not a rectangle, so the
 * app finds the largest axis-aligned rectangle that fits inside the traced outline
 * once a safety margin has been held back from the edge. Everything downstream —
 * wrapping, justification, fitting — then behaves exactly like a text box, because
 * by that point it is one.
 */

/** Rasterise a polygon into a boolean grid using an even-odd scanline fill. */
function rasterise(
  poly: Poly,
  origin: { x: number; y: number },
  cell: number,
  cols: number,
  rows: number,
): Uint8Array {
  const grid = new Uint8Array(cols * rows);
  const xs: number[] = [];

  for (let r = 0; r < rows; r++) {
    const y = origin.y + (r + 0.5) * cell;
    xs.length = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const yi = poly[i].y;
      const yj = poly[j].y;
      if (yi > y !== yj > y) {
        xs.push(poly[i].x + ((y - yi) / (yj - yi)) * (poly[j].x - poly[i].x));
      }
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.ceil((xs[k] - origin.x) / cell - 0.5);
      const to = Math.floor((xs[k + 1] - origin.x) / cell - 0.5);
      for (let c = Math.max(0, from); c <= Math.min(cols - 1, to); c++) grid[r * cols + c] = 1;
    }
  }
  return grid;
}

/**
 * Chamfer distance to the nearest cell outside the shape, in grid units.
 * Two passes with 3-4 weights; more than accurate enough to hold a margin back,
 * and it keeps the margin rounded at corners rather than square.
 */
function insideDistance(grid: Uint8Array, cols: number, rows: number): Float32Array {
  const BIG = 1e9;
  const d = new Float32Array(cols * rows);
  for (let i = 0; i < d.length; i++) d[i] = grid[i] ? BIG : 0;

  const relax = (i: number, j: number, w: number) => {
    if (d[j] + w < d[i]) d[i] = d[j] + w;
  };

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      if (!grid[i]) continue;
      if (r > 0) relax(i, i - cols, 3);
      if (r > 0 && c > 0) relax(i, i - cols - 1, 4);
      if (r > 0 && c < cols - 1) relax(i, i - cols + 1, 4);
      if (c > 0) relax(i, i - 1, 3);
    }
  }
  for (let r = rows - 1; r >= 0; r--) {
    for (let c = cols - 1; c >= 0; c--) {
      const i = r * cols + c;
      if (!grid[i]) continue;
      if (r < rows - 1) relax(i, i + cols, 3);
      if (r < rows - 1 && c < cols - 1) relax(i, i + cols + 1, 4);
      if (r < rows - 1 && c > 0) relax(i, i + cols - 1, 4);
      if (c < cols - 1) relax(i, i + 1, 3);
    }
  }

  for (let i = 0; i < d.length; i++) d[i] /= 3;
  return d;
}

interface GridRect {
  c0: number;
  r0: number;
  c1: number;
  r1: number;
  area: number;
}

/**
 * Largest all-ones axis-aligned rectangle, via the classic
 * largest-rectangle-in-a-histogram sweep over each row.
 *
 * Rather than keeping only the single best, it keeps every rectangle within
 * `keepRatio` of the best area and later picks the one best centred on the shape.
 * Without that, a symmetric board can end up with its text box arbitrarily jammed
 * against one edge simply because of floating-point tie-breaking.
 */
function largestRects(grid: Uint8Array, cols: number, rows: number, keepRatio = 0.92): GridRect[] {
  const heights = new Int32Array(cols);
  const stack: number[] = [];
  let best = 0;
  const found: GridRect[] = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) heights[c] = grid[r * cols + c] ? heights[c] + 1 : 0;

    stack.length = 0;
    for (let c = 0; c <= cols; c++) {
      const hCur = c === cols ? 0 : heights[c];
      while (stack.length && heights[stack[stack.length - 1]] >= hCur) {
        const top = stack.pop()!;
        const height = heights[top];
        const left = stack.length ? stack[stack.length - 1] + 1 : 0;
        const width = c - left;
        const a = width * height;
        if (height > 0 && a >= best * keepRatio) {
          if (a > best) best = a;
          found.push({ c0: left, r0: r - height + 1, c1: c - 1, r1: r, area: a });
        }
      }
      stack.push(c);
    }
  }

  return found.filter((f) => f.area >= best * keepRatio);
}

export type TextBoxMode = 'auto' | 'bbox' | 'manual';

export interface TextBoxRequest {
  poly: Poly;
  mode: TextBoxMode;
  /** Clear space held back from the outline, in mm. */
  marginMm: number;
  /** Used when mode is 'manual'; in mm, board coordinates. */
  manual?: Rect;
}

export interface TextBoxResult {
  rect: Rect;
  /** True when the auto search couldn't find any room and we fell back. */
  degraded: boolean;
}

const insetRect = (r: Rect, m: number): Rect => ({
  x: r.x + m,
  y: r.y + m,
  w: Math.max(1, r.w - 2 * m),
  h: Math.max(1, r.h - 2 * m),
});

export function computeTextBox(req: TextBoxRequest): TextBoxResult {
  const outer = bbox(req.poly);

  if (req.mode === 'manual' && req.manual) {
    return { rect: req.manual, degraded: false };
  }
  if (req.mode === 'bbox' || req.poly.length < 3) {
    return { rect: insetRect(outer, req.marginMm), degraded: false };
  }

  // ~220 cells across the long axis: fine enough that the margin is accurate to a
  // fraction of a millimetre on a typical board, cheap enough to recompute live.
  const target = 220;
  const cell = Math.max(outer.w, outer.h) / target;
  if (!isFinite(cell) || cell <= 0) return { rect: insetRect(outer, req.marginMm), degraded: true };

  const cols = Math.max(4, Math.ceil(outer.w / cell));
  const rows = Math.max(4, Math.ceil(outer.h / cell));
  const origin = { x: outer.x, y: outer.y };

  const inside = rasterise(req.poly, origin, cell, cols, rows);
  const dist = insideDistance(inside, cols, rows);

  const marginCells = req.marginMm / cell;
  const allowed = new Uint8Array(cols * rows);
  for (let i = 0; i < allowed.length; i++) allowed[i] = dist[i] >= marginCells ? 1 : 0;

  const candidates = largestRects(allowed, cols, rows);
  if (!candidates.length) {
    return { rect: insetRect(outer, req.marginMm), degraded: true };
  }

  // Prefer the candidate whose centre sits closest to the shape's centre of area.
  const cen = centroid(req.poly);
  let bestRect = candidates[0];
  let bestScore = Infinity;
  for (const cand of candidates) {
    const mx = origin.x + ((cand.c0 + cand.c1 + 1) / 2) * cell;
    const my = origin.y + ((cand.r0 + cand.r1 + 1) / 2) * cell;
    const score = (mx - cen.x) ** 2 + (my - cen.y) ** 2;
    if (score < bestScore) {
      bestScore = score;
      bestRect = cand;
    }
  }

  return {
    rect: {
      x: origin.x + bestRect.c0 * cell,
      y: origin.y + bestRect.r0 * cell,
      w: (bestRect.c1 - bestRect.c0 + 1) * cell,
      h: (bestRect.r1 - bestRect.r0 + 1) * cell,
    },
    degraded: false,
  };
}
