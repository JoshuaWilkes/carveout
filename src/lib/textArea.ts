import { bbox, centroid, type Poly, type Pt, type Rect } from './geometry';

/**
 * Works out where the lettering is allowed to live.
 *
 * A word processor is handed a rectangle. A workpiece is not a rectangle, so the app
 * finds a rectangle that fits inside the traced outline once the margins have been held
 * back from the edge. Everything downstream — wrapping, justification, fitting — then
 * behaves exactly like a text box, because by that point it is one.
 *
 * The search space is built once and shared: `computeTextBox` picks a rectangle out of
 * it, and the interactive box tests candidate positions against the same grid while the
 * user drags. One definition of "allowed", so what the automatic placement produces and
 * what a hand-placed box is permitted to do can never disagree.
 */

/** Clear space held back from the outline on each side, in mm. */
export interface Margins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export const uniformMargins = (mm: number): Margins => ({
  top: mm,
  right: mm,
  bottom: mm,
  left: mm,
});

/** How the automatic search chooses between the rectangles that fit. */
export type TextBoxFit = 'area' | 'widest' | 'tallest';

export type TextBoxMode = 'auto' | 'bbox' | 'manual';

/**
 * Cells across the long axis of the workpiece.
 *
 * Sets how accurately a margin can be honoured: on a 600 mm board this is a little over
 * a millimetre per cell, and since every test is "is there at least this much clearance"
 * the error is always on the safe side. Queries are answered from a prefix sum, so the
 * only cost of the finer grid is building it.
 */
const GRID = 360;

/* --------------------------------------------------------------------------
 * The search space
 * ------------------------------------------------------------------------ */

export interface TextBoxSpace {
  origin: Pt;
  cell: number;
  cols: number;
  rows: number;
  /** Bounding box of the outline, in mm. */
  outer: Rect;
  /** 1 where a cell of the text box may sit, honouring every margin. */
  allowed: Uint8Array;
  /** True distance from the outline, in mm, per cell. Zero outside. */
  clearance: Float32Array;
  /** Summed-area table over `allowed`, giving O(1) rectangle tests while dragging. */
  sum: Int32Array;
}

/** Rasterise a polygon into a boolean grid using an even-odd scanline fill. */
function rasterise(
  poly: Poly,
  origin: Pt,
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

/**
 * Clearance in one direction, in mm: how far you can travel from a cell before leaving
 * the shape.
 *
 * Per-side margins need this rather than the chamfer distance above. "50 mm off the left
 * edge" is a statement about horizontal space, and on a live-edged board the true
 * distance to the outline and the distance straight out to the left are not the same
 * number — a steeply raked edge is much further away sideways than it is square-on.
 * Both get used: the directional field enforces each side's own figure, the chamfer
 * field stops a corner creeping up on a diagonal edge.
 */
function directionalDistance(
  grid: Uint8Array,
  cols: number,
  rows: number,
  cell: number,
  dir: 'left' | 'right' | 'up' | 'down',
): Float32Array {
  const d = new Float32Array(cols * rows);
  const step = (i: number, prev: number) => (grid[i] ? prev + cell : 0);

  if (dir === 'left' || dir === 'right') {
    for (let r = 0; r < rows; r++) {
      const row = r * cols;
      if (dir === 'left') {
        let prev = 0;
        for (let c = 0; c < cols; c++) prev = d[row + c] = step(row + c, prev);
      } else {
        let prev = 0;
        for (let c = cols - 1; c >= 0; c--) prev = d[row + c] = step(row + c, prev);
      }
    }
    return d;
  }

  for (let c = 0; c < cols; c++) {
    if (dir === 'up') {
      let prev = 0;
      for (let r = 0; r < rows; r++) prev = d[r * cols + c] = step(r * cols + c, prev);
    } else {
      let prev = 0;
      for (let r = rows - 1; r >= 0; r--) prev = d[r * cols + c] = step(r * cols + c, prev);
    }
  }
  return d;
}

export function buildTextBoxSpace(poly: Poly, margins: Margins): TextBoxSpace | null {
  if (poly.length < 3) return null;
  const outer = bbox(poly);
  const cell = Math.max(outer.w, outer.h) / GRID;
  if (!isFinite(cell) || cell <= 0) return null;

  const cols = Math.max(4, Math.ceil(outer.w / cell));
  const rows = Math.max(4, Math.ceil(outer.h / cell));
  const origin = { x: outer.x, y: outer.y };

  const inside = rasterise(poly, origin, cell, cols, rows);
  const clearanceCells = insideDistance(inside, cols, rows);
  const clearance = new Float32Array(cols * rows);
  for (let i = 0; i < clearance.length; i++) clearance[i] = clearanceCells[i] * cell;

  const left = directionalDistance(inside, cols, rows, cell, 'left');
  const right = directionalDistance(inside, cols, rows, cell, 'right');
  const up = directionalDistance(inside, cols, rows, cell, 'up');
  const down = directionalDistance(inside, cols, rows, cell, 'down');

  // The chamfer floor is the smallest of the four figures, so it never contradicts a
  // side the user has deliberately set to zero — it only catches the diagonal case.
  const floor = Math.min(margins.left, margins.right, margins.top, margins.bottom);

  const allowed = new Uint8Array(cols * rows);
  for (let i = 0; i < allowed.length; i++) {
    allowed[i] =
      inside[i] &&
      clearance[i] >= floor &&
      left[i] >= margins.left &&
      right[i] >= margins.right &&
      up[i] >= margins.top &&
      down[i] >= margins.bottom
        ? 1
        : 0;
  }

  const sum = new Int32Array((cols + 1) * (rows + 1));
  for (let r = 0; r < rows; r++) {
    let rowRun = 0;
    for (let c = 0; c < cols; c++) {
      rowRun += allowed[r * cols + c];
      sum[(r + 1) * (cols + 1) + c + 1] = sum[r * (cols + 1) + c + 1] + rowRun;
    }
  }

  return { origin, cell, cols, rows, outer, allowed, clearance, sum };
}

/* --------------------------------------------------------------------------
 * Queries against the space
 * ------------------------------------------------------------------------ */

/**
 * The grid range a millimetre rectangle covers.
 *
 * The nudge matters. A rectangle produced by the automatic search lands exactly on cell
 * boundaries, and without it floating-point error in the round trip through millimetres
 * pulls in one extra row or column — which is a disallowed cell, so the app's own answer
 * gets reported as not fitting. Rounding a hair inwards costs nothing (the grid is
 * already a conservative approximation) and makes the two agree.
 */
const EDGE_EPS = 1e-6;

function cellRange(space: TextBoxSpace, rect: Rect) {
  const { origin, cell, cols, rows } = space;
  const c0 = Math.max(0, Math.floor((rect.x - origin.x) / cell + EDGE_EPS));
  const r0 = Math.max(0, Math.floor((rect.y - origin.y) / cell + EDGE_EPS));
  const c1 = Math.min(cols - 1, Math.ceil((rect.x + rect.w - origin.x) / cell - EDGE_EPS) - 1);
  const r1 = Math.min(rows - 1, Math.ceil((rect.y + rect.h - origin.y) / cell - EDGE_EPS) - 1);
  return { c0, r0, c1, r1 };
}

/** Does every cell the rectangle touches have the clearance the margins ask for? */
export function rectFits(space: TextBoxSpace, rect: Rect): boolean {
  if (rect.w <= 0 || rect.h <= 0) return false;
  // A rectangle poking outside the outline's own bounding box can never fit.
  const { outer } = space;
  const eps = space.cell * 0.5;
  if (
    rect.x < outer.x - eps ||
    rect.y < outer.y - eps ||
    rect.x + rect.w > outer.x + outer.w + eps ||
    rect.y + rect.h > outer.y + outer.h + eps
  ) {
    return false;
  }

  const { c0, r0, c1, r1 } = cellRange(space, rect);
  if (c1 < c0 || r1 < r0) return false;
  const stride = space.cols + 1;
  const total =
    space.sum[(r1 + 1) * stride + c1 + 1] -
    space.sum[r0 * stride + c1 + 1] -
    space.sum[(r1 + 1) * stride + c0] +
    space.sum[r0 * stride + c0];
  return total === (c1 - c0 + 1) * (r1 - r0 + 1);
}

/**
 * Smallest true distance from the rectangle's edge to the outline, in mm.
 *
 * Only the boundary is walked. Any interior cell is already known to clear the smallest
 * of the four margins — that is what `rectFits` guarantees — so the tightest spot on a
 * box that fits is always on its edge.
 */
export function rectClearance(space: TextBoxSpace, rect: Rect): number {
  const { c0, r0, c1, r1 } = cellRange(space, rect);
  if (c1 < c0 || r1 < r0) return 0;
  let min = Infinity;
  const at = (c: number, r: number) => {
    const v = space.clearance[r * space.cols + c];
    if (v < min) min = v;
  };
  for (let c = c0; c <= c1; c++) {
    at(c, r0);
    at(c, r1);
  }
  for (let r = r0; r <= r1; r++) {
    at(c0, r);
    at(c1, r);
  }
  return min === Infinity ? 0 : min;
}

/* --------------------------------------------------------------------------
 * Automatic placement
 * ------------------------------------------------------------------------ */

interface GridRect {
  c0: number;
  r0: number;
  c1: number;
  r1: number;
}

/**
 * Every maximal all-ones axis-aligned rectangle, via the classic
 * largest-rectangle-in-a-histogram sweep over each row.
 *
 * All of them are kept rather than only the biggest, because "biggest" depends on the
 * question being asked: the widest rectangle on a live-edged slab is routinely not the
 * one with the largest area, and for lettering the width is usually what matters.
 */
function allRects(grid: Uint8Array, cols: number, rows: number): GridRect[] {
  const heights = new Int32Array(cols);
  const stack: number[] = [];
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
        if (height > 0 && c - left > 0) {
          found.push({ c0: left, r0: r - height + 1, c1: c - 1, r1: r });
        }
      }
      stack.push(c);
    }
  }
  return found;
}

const rectW = (r: GridRect) => r.c1 - r.c0 + 1;
const rectH = (r: GridRect) => r.r1 - r.r0 + 1;

/**
 * How much of the balanced box's other dimension a lopsided rule must keep.
 *
 * Without this, "tallest" means the tallest rectangle that fits anywhere, which on a
 * live-edged slab is a one-column strip through the deepest point — correct by the
 * letter of the objective and useless for lettering. Holding the other dimension to
 * half of what the largest-area box managed keeps the answer recognisably a text box:
 * "the tallest box that is still a sensible width", which is what asking for the
 * tallest box actually means.
 */
const SECONDARY_FLOOR = 0.5;

const centreScore = (r: GridRect, space: TextBoxSpace, on: Pt) => {
  const mx = space.origin.x + ((r.c0 + r.c1 + 1) / 2) * space.cell;
  const my = space.origin.y + ((r.r0 + r.r1 + 1) / 2) * space.cell;
  return (mx - on.x) ** 2 + (my - on.y) ** 2;
};

const bestBy = <T,>(items: T[], score: (t: T) => number): T =>
  items.reduce((a, b) => (score(b) < score(a) ? b : a));

/**
 * Choose between the rectangles that fit.
 *
 * Near-ties are kept and settled on centring, rather than taken in whatever order the
 * sweep happened to emit them. Without that a symmetric board ends up with its text box
 * jammed against one edge purely on floating-point tie-breaking, which looks like a bug
 * even though the dimensions are right.
 */
function pickRect(cands: GridRect[], fit: TextBoxFit, centreOn: Pt, space: TextBoxSpace): GridRect {
  const area = (r: GridRect) => rectW(r) * rectH(r);

  // The largest-area rectangle is computed whatever the rule, because it is the
  // reference the lopsided rules are held against.
  let bestArea = 0;
  for (const r of cands) bestArea = Math.max(bestArea, area(r));
  // Only near-exact ties are settled on centring. A wider band was tempting — it
  // centres more boxes — but it lets "largest" hand back visibly less room than
  // "widest" does, which reads as a bug whatever the reasoning behind it.
  const balanced = bestBy(
    cands.filter((r) => area(r) >= bestArea * 0.995),
    (r) => centreScore(r, space, centreOn),
  );

  if (fit === 'area') return balanced;

  const primary = fit === 'widest' ? rectW : rectH;
  const secondary = fit === 'widest' ? rectH : rectW;
  const floor = secondary(balanced) * SECONDARY_FLOOR;

  const usable = cands.filter((r) => secondary(r) >= floor);
  if (!usable.length) return balanced;

  let bestPrimary = 0;
  for (const r of usable) bestPrimary = Math.max(bestPrimary, primary(r));
  // The headline dimension is held almost exactly — it is the thing that was asked for.
  const round1 = usable.filter((r) => primary(r) >= bestPrimary * 0.999);

  let bestSecondary = 0;
  for (const r of round1) bestSecondary = Math.max(bestSecondary, secondary(r));
  const round2 = round1.filter((r) => secondary(r) >= bestSecondary * 0.98);

  return bestBy(round2, (r) => centreScore(r, space, centreOn));
}

const toRect = (g: GridRect, space: TextBoxSpace): Rect => ({
  x: space.origin.x + g.c0 * space.cell,
  y: space.origin.y + g.r0 * space.cell,
  w: rectW(g) * space.cell,
  h: rectH(g) * space.cell,
});

const insetRect = (r: Rect, m: Margins): Rect => ({
  x: r.x + m.left,
  y: r.y + m.top,
  w: Math.max(1, r.w - m.left - m.right),
  h: Math.max(1, r.h - m.top - m.bottom),
});

/**
 * A hand-placed box is stored as fractions of the workpiece, not millimetres.
 *
 * The reference measurement that sets the real size is the figure most likely to be
 * corrected after the fact, and a box pinned in absolute millimetres would sit still
 * while the piece resized underneath it. Fractions keep the layout you arranged.
 */
export const manualToRect = (f: Rect, outer: Rect): Rect => ({
  x: outer.x + f.x * outer.w,
  y: outer.y + f.y * outer.h,
  w: f.w * outer.w,
  h: f.h * outer.h,
});

export const rectToManual = (r: Rect, outer: Rect): Rect => ({
  x: outer.w > 0 ? (r.x - outer.x) / outer.w : 0,
  y: outer.h > 0 ? (r.y - outer.y) / outer.h : 0,
  w: outer.w > 0 ? r.w / outer.w : 1,
  h: outer.h > 0 ? r.h / outer.h : 1,
});

export interface TextBoxRequest {
  poly: Poly;
  mode: TextBoxMode;
  margins: Margins;
  fit: TextBoxFit;
  /** Used when mode is 'manual'; fractions of the workpiece bounding box. */
  manual?: Rect | null;
  /** Prebuilt space, when the caller already has one for these margins. */
  space?: TextBoxSpace | null;
}

export interface TextBoxResult {
  rect: Rect;
  /** True when the search couldn't find any room and we fell back. */
  degraded: boolean;
  /** True when a hand-placed box breaks out of the outline or its margins. */
  outside: boolean;
}

export function computeTextBox(req: TextBoxRequest): TextBoxResult {
  const outer = bbox(req.poly);

  if (req.mode === 'manual' && req.manual) {
    const rect = manualToRect(req.manual, outer);
    const space = req.space ?? buildTextBoxSpace(req.poly, req.margins);
    return { rect, degraded: false, outside: !!space && !rectFits(space, rect) };
  }
  if (req.mode === 'bbox' || req.poly.length < 3) {
    return { rect: insetRect(outer, req.margins), degraded: false, outside: false };
  }

  const space = req.space ?? buildTextBoxSpace(req.poly, req.margins);
  if (!space) {
    return { rect: insetRect(outer, req.margins), degraded: true, outside: false };
  }

  const cands = allRects(space.allowed, space.cols, space.rows);
  if (!cands.length) {
    return { rect: insetRect(outer, req.margins), degraded: true, outside: false };
  }

  const picked = pickRect(cands, req.fit, centroid(req.poly), space);
  return { rect: toRect(picked, space), degraded: false, outside: false };
}
