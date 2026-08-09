import type { Font } from 'opentype.js';
import { distanceInside } from '../distanceTransform';
import type { Pt, Rect } from '../geometry';
import { commandBounds, type PathCommandLike } from '../pathBounds';
import {
  mergeCloseNodes,
  pruneSkeleton,
  thin,
  traceSkeleton,
  type SkelPt,
  type Skeleton,
  type SkeletonBranch,
} from './medialAxis';
import { flattenCommands, rasteriseOutlineMm, type GlyphRaster } from './raster';

/**
 * What a letter looks like to someone holding a chisel.
 *
 * A typographer describes a glyph by its outline. A carver needs the opposite
 * description: where the trenches run, how wide each one is along its length, which
 * are straight and which are arcs of what radius, where they meet, and how small the
 * enclosed spaces get. This module produces that description, entirely from the real
 * outline of the real font file, so the guide is about the letter that will actually
 * be cut rather than about a generic alphabet.
 *
 * Three things have to happen to get from a medial axis to a list of cuts:
 *
 *   1. The ridge is found by thinning the filled letter. Its height above the floor
 *      — the distance to the nearest edge — is the half-width of the stroke, which is
 *      also exactly the quantity that fixes the depth of a V cut. The ridge is where
 *      the two walls meet, whether they were converged on from the edges or opened out
 *      from a parting-tool groove.
 *   2. Branches are chained through junctions by continuity. The medial axis of an H
 *      breaks each upright into two pieces at the crossbar; a carver cuts each
 *      upright as one stroke, top to bottom, so the pieces are joined back up when
 *      they run into one another straight.
 *   3. Serifs are separated from strokes. A serif is a short chain landing at the
 *      very end of a long one, and it is a real cut — but a late one, made after the
 *      stroke it finishes, so it is labelled rather than merged or discarded.
 *
 * Everything here is measured in EM UNITS — 1.0 is the em square — and nothing here
 * knows about tools or timber. Width is exactly proportional to size, so a glyph is
 * analysed once per font and then scaled to whatever the design settles on: the same
 * bargain `textLayout` makes with its em-space measurement cache. Depths, tool
 * choices, grain and cutting order belong to `carvePlan`, which reads this.
 */

export type StrokeKind = 'stem' | 'bar' | 'diagonal' | 'curve' | 'serif' | 'dot';

export interface StrokeSample {
  x: number;
  y: number;
  /** Full width of the stroke here, in em: twice the distance to the nearest wall. */
  width: number;
  /** Distance along the stroke from its start, in em. */
  at: number;
  /** Direction of travel, as a unit vector. */
  tx: number;
  ty: number;
}

export interface Terminal {
  /** Ink measured square across the stroke just inside its end, in em. */
  width: number;
  /** True when the end flares out well past the stroke — a serif, or a slab foot. */
  serifed: boolean;
}

export interface RawStroke {
  kind: StrokeKind;
  samples: StrokeSample[];
  /** The ends of the stroke, where they are free rather than running into another. */
  startTerminal: Terminal | null;
  endTerminal: Terminal | null;
  length: number;
  widthMin: number;
  widthMax: number;
  widthMean: number;
  /** Radius of the best-fit circle, in em. Null when the stroke reads as straight. */
  radius: number | null;
  /** How far the stroke turns end to end, in radians. Positive turns clockwise. */
  turn: number;
  /** Angle of the stroke, degrees clockwise from east, in the range (-180, 180]. */
  angle: number;
  /** True when the stroke closes on itself, as the ring of an O does. */
  closed: boolean;
  /** Index of the stroke this one finishes, for a serif. */
  servesIndex: number | null;
}

export interface Junction {
  x: number;
  y: number;
  /** Width of the fattest stroke arriving, in em — the junction is the deepest point. */
  width: number;
  /** How many strokes meet. */
  arms: number;
}

export interface Counter {
  x: number;
  y: number;
  /** Radius of the largest circle that fits inside the enclosed space, in em. */
  radius: number;
}

export interface GlyphShape {
  char: string;
  /** Ink bounds in em, y down, relative to the baseline origin. */
  box: Rect;
  strokes: RawStroke[];
  junctions: Junction[];
  counters: Counter[];
  /** Outline path data at 1000 units per em, y down, baseline at the origin. */
  path: string;
  /** Total length of trench to be cut, in em. */
  cutLength: number;
  widthMin: number;
  widthMax: number;
  /** Tightest arc anywhere in the letter, in em. Null when nothing is curved. */
  tightestRadius: number | null;
  /** True when there was no outline to measure — a space, or a missing glyph. */
  blank: boolean;
}

const PATH_UNITS = 1000;

/** How far two branches may turn through a junction and still be one stroke. */
const CHAIN_MAX_TURN_DEG = 55;
/** How unlike in width two branches may be and still be one stroke. */
const CHAIN_MAX_WIDTH_RATIO = 2.3;
/** A chain this much shorter than the one it lands on may be a finishing detail… */
const SERIF_LENGTH_RATIO = 0.45;
/** …and no longer than this multiple of that stroke's width, which is what a serif is… */
const SERIF_WIDTH_SPAN = 2.2;
/** …and it has to land this close to that stroke's end, as a fraction of its length. */
const SERIF_END_ZONE = 0.2;

/* --------------------------------------------------------------------------
 * Small numerical helpers
 * ------------------------------------------------------------------------ */

/** Least-squares circle through a set of points (Kåsa). Null when they lie in a line. */
function fitCircle(pts: Pt[]): { cx: number; cy: number; r: number } | null {
  const n = pts.length;
  if (n < 4) return null;

  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  let sz = 0;
  let sxz = 0;
  let syz = 0;
  for (const p of pts) {
    const z = p.x * p.x + p.y * p.y;
    sx += p.x;
    sy += p.y;
    sxx += p.x * p.x;
    syy += p.y * p.y;
    sxy += p.x * p.y;
    sz += z;
    sxz += p.x * z;
    syz += p.y * z;
  }

  // Normal equations for z = 2a·x + 2b·y + c, solved by Cramer's rule.
  const m = [
    [sxx, sxy, sx],
    [sxy, syy, sy],
    [sx, sy, n],
  ];
  const rhs = [sxz, syz, sz];
  const det3 = (a: number[][]): number =>
    a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) -
    a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) +
    a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);

  const det = det3(m);
  const scale = Math.abs(sxx) + Math.abs(syy) + n;
  if (Math.abs(det) < 1e-12 * scale) return null;

  const withCol = (col: number): number[][] =>
    m.map((row, i) => row.map((v, j) => (j === col ? rhs[i] : v)));

  const a = det3(withCol(0)) / det;
  const b = det3(withCol(1)) / det;
  const c = det3(withCol(2)) / det;
  const cx = a / 2;
  const cy = b / 2;
  const rSq = c + cx * cx + cy * cy;
  if (!(rSq > 0)) return null;
  return { cx, cy, r: Math.sqrt(rSq) };
}

/** Even-spaced resample of a polyline, with the radius carried along. */
function resample(pts: SkelPt[], step: number): SkelPt[] {
  if (pts.length < 2) return pts.slice();
  const out: SkelPt[] = [pts[0]];
  let carry = 0;

  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const seg = Math.hypot(b.x - a.x, b.y - a.y);
    if (seg <= 1e-9) continue;
    let t = step - carry;
    while (t <= seg) {
      const f = t / seg;
      out.push({
        x: a.x + (b.x - a.x) * f,
        y: a.y + (b.y - a.y) * f,
        r: a.r + (b.r - a.r) * f,
      });
      t += step;
    }
    carry = seg - (t - step);
  }
  const last = pts[pts.length - 1];
  const tail = out[out.length - 1];
  if (Math.hypot(last.x - tail.x, last.y - tail.y) > step * 0.35) out.push(last);
  return out;
}

/**
 * Light smoothing of the ridge.
 *
 * Thinning works on a square lattice, so even a perfectly straight stem comes back
 * with a one-pixel wobble on it. That wobble is invisible in the drawing and fatal to
 * a curvature estimate, so it is averaged out before anything is fitted. The ends are
 * held still: they are where the cut starts and stops.
 */
function smooth(pts: SkelPt[], passes = 2, closed = false): SkelPt[] {
  let cur = pts;
  for (let p = 0; p < passes; p++) {
    if (cur.length < 5) return cur;
    const next: SkelPt[] = cur.map((q) => ({ ...q }));
    for (let i = 0; i < cur.length; i++) {
      if (!closed && (i === 0 || i === cur.length - 1)) continue;
      const a = cur[(i - 1 + cur.length) % cur.length];
      const b = cur[i];
      const c = cur[(i + 1) % cur.length];
      next[i] = {
        x: (a.x + 2 * b.x + c.x) / 4,
        y: (a.y + 2 * b.y + c.y) / 4,
        r: (a.r + 2 * b.r + c.r) / 4,
      };
    }
    cur = next;
  }
  return cur;
}

const normaliseAngle = (deg: number): number => {
  let a = deg;
  while (a <= -180) a += 360;
  while (a > 180) a -= 360;
  return a;
};

/** A terminal flaring this much wider than its stroke is a serif rather than a blunt end. */
const SERIF_FLARE = 1.45;

/** How far the letter runs in one direction from a point, in pixels. */
function reach(raster: GlyphRaster, x: number, y: number, dx: number, dy: number): number {
  const { w, h, mask } = raster;
  let d = 0;
  for (let step = 0; step < 3000; step++) {
    const px = Math.round(x + dx * d);
    const py = Math.round(y + dy * d);
    if (px < 0 || py < 0 || px >= w || py >= h || !mask[py * w + px]) break;
    d += 0.5;
  }
  return d;
}

/* --------------------------------------------------------------------------
 * Chaining branches into strokes
 * ------------------------------------------------------------------------ */

interface ChainEnd {
  branch: number;
  /** 0 for the branch's start, 1 for its end. */
  side: 0 | 1;
}

export interface Chain {
  /** Branches in order, each flagged if it is traversed backwards. */
  parts: Array<{ branch: number; flip: boolean }>;
  closed: boolean;
  /** Node the chain starts at, and the node it finishes at. */
  startNode: number;
  endNode: number;
  /** Nodes passed through on the way, with the distance along the chain in pixels. */
  through: Array<{ node: number; at: number }>;
  length: number;
}

/**
 * Which way a branch is really travelling as it arrives at a node.
 *
 * Reading the tangent at the node itself does not work, and the reason is worth
 * stating because it decides whether an L comes out as two cuts or one. The medial
 * axis rounds every inside corner: at the foot of an L the ridge swings out of the
 * corner on a curve of its own and only settles onto the foot's own line a stroke-
 * width away. A tangent taken at the corner therefore reads about 68° for what is
 * plainly a right angle — just inside any threshold loose enough to let the two
 * halves of a real curve join up.
 *
 * So the junction's zone of influence is skipped, an arc is fitted to the clean run
 * of branch beyond it, and the direction is the tangent that arc has where the branch
 * meets the node. On a straight branch the fit degenerates and the chord does the
 * same job. Either way the answer describes the stroke rather than the corner.
 */
function arriveDir(branch: SkeletonBranch, side: 0 | 1): Pt {
  const pts = branch.pts;
  const tip = side === 0 ? pts[0] : pts[pts.length - 1];
  const far = side === 0 ? pts[pts.length - 1] : pts[0];

  const chord = (): Pt => {
    const dx = tip.x - far.x;
    const dy = tip.y - far.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) {
      // A closed ring has no chord; fall back to the step at the end of it.
      const step = side === 0 ? pts[1] : pts[pts.length - 2];
      const sx = tip.x - step.x;
      const sy = tip.y - step.y;
      const slen = Math.hypot(sx, sy) || 1;
      return { x: sx / slen, y: sy / slen };
    }
    return { x: dx / len, y: dy / len };
  };

  // Thin the branch out before fitting: sixty points describe an arc as well as six
  // hundred do, and the fit is called for every pair of ends at every junction.
  const stride = Math.max(1, Math.floor(pts.length / 60));
  const sample: SkelPt[] = [];
  for (let k = 0; k < pts.length; k += stride) sample.push(pts[k]);
  if (sample.length < 6) return chord();

  const fit = fitCircle(sample);
  if (!fit || !Number.isFinite(fit.r) || fit.r > branch.length * 6) return chord();

  // Only believe the arc if the branch really lies on it. A straight branch will
  // "fit" some enormous circle, and an S-shaped one will fit nothing.
  let residual = 0;
  for (const p of sample) {
    residual += Math.abs(Math.hypot(p.x - fit.cx, p.y - fit.cy) - fit.r);
  }
  residual /= sample.length;
  if (residual > Math.max(1.2, fit.r * 0.05)) return chord();

  // The direction of travel at the node is square to the radius there.
  const vx = tip.x - fit.cx;
  const vy = tip.y - fit.cy;
  const len = Math.hypot(vx, vy) || 1;
  const t = { x: -vy / len, y: vx / len };
  const c = chord();
  return t.x * c.x + t.y * c.y >= 0 ? t : { x: -t.x, y: -t.y };
}

/** Mean stroke radius near one end of a branch. */
function endRadius(branch: SkeletonBranch, side: 0 | 1): number {
  const pts = branch.pts;
  const take = Math.min(pts.length, 5);
  let sum = 0;
  for (let i = 0; i < take; i++) sum += side === 0 ? pts[i].r : pts[pts.length - 1 - i].r;
  return sum / take;
}

/**
 * Join branches that run straight into one another at a junction.
 *
 * Matching is greedy on the straightest available pair, which is what makes an X come
 * out as two diagonals crossing rather than four spokes: the two pairs that continue
 * each other are both much straighter than any of the four bent alternatives, so they
 * are taken first and the ambiguity never arises.
 */
export function assembleChains(skel: Skeleton): Chain[] {
  const ends = new Map<number, ChainEnd[]>();
  skel.branches.forEach((b, i) => {
    for (const [node, side] of [
      [b.from, 0],
      [b.to, 1],
    ] as Array<[number, 0 | 1]>) {
      const list = ends.get(node) ?? [];
      list.push({ branch: i, side });
      ends.set(node, list);
    }
  });

  /** partner[branch][side] — the end this end continues into. */
  const partner: Array<[ChainEnd | null, ChainEnd | null]> = skel.branches.map(() => [null, null]);

  ends.forEach((list) => {
    if (list.length < 2) return;
    const options: Array<{ a: number; b: number; turn: number }> = [];

    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const ea = list[i];
        const eb = list[j];
        // A branch cannot continue into its own other end unless it is a ring.
        if (ea.branch === eb.branch && skel.branches[ea.branch].from !== skel.branches[ea.branch].to)
          continue;

        const da = arriveDir(skel.branches[ea.branch], ea.side);
        const db = arriveDir(skel.branches[eb.branch], eb.side);
        // Leaving along b means travelling against the direction b arrives from.
        const dot = Math.max(-1, Math.min(1, da.x * -db.x + da.y * -db.y));
        const turn = (Math.acos(dot) * 180) / Math.PI;
        if (turn > CHAIN_MAX_TURN_DEG) continue;

        const ra = endRadius(skel.branches[ea.branch], ea.side);
        const rb = endRadius(skel.branches[eb.branch], eb.side);
        const ratio = Math.max(ra, rb) / Math.max(1e-6, Math.min(ra, rb));
        if (ratio > CHAIN_MAX_WIDTH_RATIO) continue;

        options.push({ a: i, b: j, turn });
      }
    }

    options.sort((p, q) => p.turn - q.turn);
    const taken = new Set<number>();
    for (const o of options) {
      if (taken.has(o.a) || taken.has(o.b)) continue;
      taken.add(o.a);
      taken.add(o.b);
      const ea = list[o.a];
      const eb = list[o.b];
      partner[ea.branch][ea.side] = eb;
      partner[eb.branch][eb.side] = ea;
    }
  });

  const used = new Uint8Array(skel.branches.length);
  const chains: Chain[] = [];

  const walk = (start: ChainEnd): Chain => {
    const parts: Array<{ branch: number; flip: boolean }> = [];
    const through: Array<{ node: number; at: number }> = [];
    let cur: ChainEnd | null | undefined = start;
    let length = 0;
    let startNode = -1;
    let endNode = -1;

    while (cur && !used[cur.branch]) {
      const b = skel.branches[cur.branch];
      used[cur.branch] = 1;
      // Entering at side 0 means travelling forwards along the branch.
      const flip: boolean = cur.side === 1;
      parts.push({ branch: cur.branch, flip });
      if (startNode === -1) startNode = flip ? b.to : b.from;
      length += b.length;
      endNode = flip ? b.from : b.to;

      const exit: 0 | 1 = flip ? 0 : 1;
      const next: ChainEnd | null = partner[cur.branch][exit];
      if (next) through.push({ node: endNode, at: length });
      cur = next;
      if (cur && used[cur.branch]) break;
    }

    return {
      parts,
      closed: parts.length > 0 && startNode === endNode && through.length > 0,
      startNode,
      endNode,
      through,
      length,
    };
  };

  // Free ends first, so every open chain is walked from one of its two tips and
  // comes out in one piece; whatever is left over is a closed ring.
  skel.branches.forEach((_, i) => {
    for (const side of [0, 1] as const) {
      if (used[i] || partner[i][side]) continue;
      const otherSide: 0 | 1 = side === 0 ? 1 : 0;
      if (partner[i][otherSide] === null && side === 1) continue; // lone branch, done once
      chains.push(walk({ branch: i, side }));
    }
  });
  skel.branches.forEach((_, i) => {
    if (!used[i]) chains.push(walk({ branch: i, side: 0 }));
  });

  return chains.filter((c) => c.parts.length > 0);
}

/** Pixel points along a whole chain, junction duplicates removed. */
export function chainPoints(skel: Skeleton, chain: Chain): SkelPt[] {
  const out: SkelPt[] = [];
  for (const part of chain.parts) {
    const pts = part.flip ? skel.branches[part.branch].pts.slice().reverse() : skel.branches[part.branch].pts;
    for (const p of pts) {
      const last = out[out.length - 1];
      if (last && Math.hypot(last.x - p.x, last.y - p.y) < 0.4) continue;
      out.push(p);
    }
  }
  return out;
}

/* --------------------------------------------------------------------------
 * Counters
 * ------------------------------------------------------------------------ */

/**
 * Enclosed spaces — the bowl of an O, the two eyes of a B, the triangle in an A.
 *
 * These decide what the carver can physically get a tool into, so each is reported
 * with the radius of the largest circle that fits inside it. Anything the flood fill
 * from the border can reach is simply outside the letter and is not a counter.
 */
function findCounters(raster: GlyphRaster): Counter[] {
  const { w, h, mask, scale } = raster;
  const n = w * h;
  const outside = new Uint8Array(n);
  const stack: number[] = [];

  for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1);

  while (stack.length) {
    const i = stack.pop()!;
    if (i < 0 || i >= n || outside[i] || mask[i]) continue;
    outside[i] = 1;
    const x = i % w;
    if (x > 0) stack.push(i - 1);
    if (x < w - 1) stack.push(i + 1);
    if (i >= w) stack.push(i - w);
    if (i < n - w) stack.push(i + w);
  }

  const background = new Uint8Array(n);
  for (let i = 0; i < n; i++) background[i] = mask[i] ? 0 : 1;
  const room = distanceInside(background, w, h);

  const seen = new Uint8Array(n);
  const counters: Counter[] = [];
  for (let i = 0; i < n; i++) {
    if (mask[i] || outside[i] || seen[i]) continue;
    let best = -1;
    let bestR = 0;
    let count = 0;
    const queue = [i];
    seen[i] = 1;
    while (queue.length) {
      const p = queue.pop()!;
      count++;
      if (room[p] > bestR) {
        bestR = room[p];
        best = p;
      }
      const x = p % w;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
        if (q < 0 || q >= n || seen[q] || mask[q]) continue;
        seen[q] = 1;
        queue.push(q);
      }
    }
    // A hair's gap where two contours very nearly touch is a rasterising artefact
    // rather than a counter anybody has to carve — and worse, whether it appears at
    // all depends on the resolution it was rasterised at, so anything this marginal
    // would come and go with the letter size.
    if (count < 12 || bestR < 1.6) continue;
    counters.push({
      x: raster.originX + (best % w) / scale,
      y: raster.originY + Math.floor(best / w) / scale,
      radius: bestR / scale,
    });
  }
  return counters.sort((a, b) => b.radius - a.radius);
}

/* --------------------------------------------------------------------------
 * Strokes
 * ------------------------------------------------------------------------ */

/**
 * Where the ink really stops, past the end of the pruned ridge.
 *
 * Pruning cuts the fork off a blunt stroke end, which leaves the ridge stopping short
 * of the terminal by roughly the half-width of the stroke. That matters: the length
 * of the cut, and where the carver puts the tool down, are both about the ink. So
 * each free end is pushed back out along its own tangent until it runs out of letter.
 */
function extendTerminal(raster: GlyphRaster, pts: SkelPt[]): { pts: SkelPt[]; added: number } {
  if (pts.length < 2) return { pts, added: 0 };
  const b = pts[pts.length - 1];

  // Direction is taken over a decent run of the tail rather than from the final
  // segment. The last segment is one pixel of a lattice, and where a serif has just
  // been pruned away it is also the segment most likely to be pointing off sideways
  // into where the serif used to be.
  const back = pts[Math.max(0, pts.length - 1 - Math.max(3, Math.round(pts.length * 0.2)))];
  const len = Math.hypot(b.x - back.x, b.y - back.y);
  if (len < 1e-6) return { pts, added: 0 };
  const dx = (b.x - back.x) / len;
  const dy = (b.y - back.y) / len;

  // A terminal is at most a stroke-width away; anything further means the direction
  // is wrong and the probe has escaped down the letter rather than off the end of it.
  // Half a pixel comes off because `reach` reports where the letter stops, and the
  // end of a cut belongs just inside that rather than just outside it.
  const out = Math.min(reach(raster, b.x, b.y, dx, dy) - 0.5, b.r * 2.5);
  if (out < 0.75) return { pts, added: 0 };

  const extended = pts.slice();
  const steps = Math.max(1, Math.round(out / 2));
  for (let i = 1; i <= steps; i++) {
    const d = (out * i) / steps;
    const x = b.x + dx * d;
    const y = b.y + dy * d;
    // Measure the extension's width off the mask rather than assuming a taper. A
    // blunt terminal stays the width of its stroke right to the end, and a pointed
    // one really does run out — inventing either would be inventing a stroke width.
    const across = (reach(raster, x, y, -dy, dx) + reach(raster, x, y, dy, -dx)) / 2;
    extended.push({ x, y, r: Math.max(0.4, Math.min(b.r, across)) });
  }
  return { pts: extended, added: out };
}

/**
 * Measure the end of a stroke to see whether it is serifed.
 *
 * Pruning takes the serif's arms off the skeleton — they are a flare on the end of
 * the stroke rather than a cut of their own, and on a bracketed face they sweep out
 * of the stem so smoothly that no angle rule can separate them from it. So the
 * question is put to the ink instead: measure square across the letter a little way
 * inside the tip, and compare that with the width of the stroke behind it. A blunt
 * terminal reads the same as its stroke; a serif reads half as wide again or more.
 *
 * The measurement is taken slightly inside the tip because at the tip itself a
 * pointed or rounded end measures nothing at all.
 */
function measureTerminal(
  raster: GlyphRaster,
  samples: StrokeSample[],
  atEnd: boolean,
  bodyWidth: number,
): Terminal {
  const scale = raster.scale;
  const tip = atEnd ? samples[samples.length - 1] : samples[0];
  const inset = Math.max(bodyWidth * 0.45, 1.5 / scale);
  const target = atEnd ? tip.at - inset : tip.at + inset;

  let probe = tip;
  for (const s of samples) {
    if (atEnd ? s.at <= target : s.at >= target) {
      probe = s;
      if (!atEnd) break;
    }
  }

  const px = (probe.x - raster.originX) * scale;
  const py = (probe.y - raster.originY) * scale;
  const across =
    reach(raster, px, py, -probe.ty, probe.tx) + reach(raster, px, py, probe.ty, -probe.tx);
  const width = across / scale;

  return { width, serifed: bodyWidth > 0 && width > bodyWidth * SERIF_FLARE };
}

/**
 * Keep a smoothed ridge inside the letter.
 *
 * Smoothing is a 1-2-1 average, which shrinks a curve towards its centre. On a gentle
 * arc that is invisible; on a tight loop — the small bowl of an ampersand, the eye of
 * a script letter — it can pull the line clean out through the inside of the stroke,
 * and a centreline outside the letter is an instruction to cut into good wood.
 *
 * So each smoothed point is only accepted while it is still in the ink. Where it is
 * not, it is walked back towards where it was before smoothing, which by construction
 * was on the ridge.
 */
function holdInside(raster: GlyphRaster, before: SkelPt[], after: SkelPt[]): SkelPt[] {
  const { w, h, mask } = raster;
  const solid = (x: number, y: number): boolean => {
    const px = Math.round(x);
    const py = Math.round(y);
    return px >= 0 && py >= 0 && px < w && py < h && mask[py * w + px] === 1;
  };

  return after.map((p, i) => {
    if (solid(p.x, p.y)) return p;

    const origin = before[i] ?? p;
    for (let t = 0.25; t <= 1.0001; t += 0.25) {
      const x = p.x + (origin.x - p.x) * t;
      const y = p.y + (origin.y - p.y) * t;
      if (solid(x, y)) return { ...p, x, y };
    }

    // Where even the unsmoothed point is outside — which happens on a glyph tangled
    // enough that the junctions merged across a gap, an ampersand being the usual
    // culprit — take the nearest ink there is. The guarantee that matters is that no
    // part of a trench is ever drawn over wood that is not going to be cut.
    for (let r = 1; r <= 12; r++) {
      for (let a = 0; a < 16; a++) {
        const t = (a / 16) * Math.PI * 2;
        const x = origin.x + Math.cos(t) * r;
        const y = origin.y + Math.sin(t) * r;
        if (solid(x, y)) return { ...p, x, y };
      }
    }
    return origin;
  });
}

function classify(samples: StrokeSample[], radius: number | null, turn: number): StrokeKind {
  if (samples.length < 2) return 'dot';
  const a = samples[0];
  const b = samples[samples.length - 1];
  const angle = Math.abs(normaliseAngle((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI));

  if (radius !== null && Math.abs(turn) > 0.5) return 'curve';
  // The bands are narrow on purpose. The legs of an A sit only 12° or so off
  // vertical, and calling those uprights would tell the carver the wrong thing about
  // how they meet the grain.
  if (Math.abs(angle - 90) < 15) return 'stem';
  if (angle < 15 || angle > 165) return 'bar';
  return 'diagonal';
}

function buildStroke(
  raster: GlyphRaster,
  raw: SkelPt[],
  closed: boolean,
  freeStart: boolean,
  freeEnd: boolean,
): RawStroke | null {
  const scale = raster.scale;

  if (raw.length === 1) {
    const p = raw[0];
    const width = (p.r * 2) / scale;
    return {
      kind: 'dot',
      samples: [
        {
          x: raster.originX + p.x / scale,
          y: raster.originY + p.y / scale,
          width,
          at: 0,
          tx: 1,
          ty: 0,
        },
      ],
      startTerminal: null,
      endTerminal: null,
      length: 0,
      widthMin: width,
      widthMax: width,
      widthMean: width,
      radius: null,
      turn: 0,
      angle: 0,
      closed: false,
      servesIndex: null,
    };
  }

  let pts = raw;
  let addedEnd = 0;
  let addedStart = 0;
  if (freeEnd) {
    const grown = extendTerminal(raster, pts);
    pts = grown.pts;
    addedEnd = grown.added;
  }
  if (freeStart) {
    const grown = extendTerminal(raster, pts.slice().reverse());
    pts = grown.pts.reverse();
    addedStart = grown.added;
  }

  const total = pts.reduce(
    (sum, p, i) => (i ? sum + Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) : 0),
    0,
  );
  const step = Math.max(1.5, Math.min(7, total / 48));
  const even = resample(pts, step);
  pts = holdInside(raster, even, smooth(even, 2, closed));
  if (pts.length < 2) return null;

  const samples: StrokeSample[] = [];
  let run = 0;
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    if (i > 0) run += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);

    // Twice the distance to the nearest wall. This is the same quantity the carving
    // preview turns into a depth, so the guide's widths and the preview's grooves
    // are two readings of one number rather than two estimates of one thing.
    samples.push({
      x: raster.originX + pts[i].x / scale,
      y: raster.originY + pts[i].y / scale,
      width: (pts[i].r * 2) / scale,
      at: run / scale,
      tx: dx / len,
      ty: dy / len,
    });
  }

  const length = run / scale;

  /**
   * Width statistics come from the body of the stroke, not from its ends.
   *
   * A pointed terminal — the apex of a W, the tail of a script letter — genuinely
   * narrows to nothing, and reporting that as the stroke's narrowest point would say
   * the letter has a hairline in it when it has an ordinary stroke with a point on
   * the end. Nobody carves the last tenth of a millimetre of a point as a separate
   * stroke, and warning about it would bury the cases where a face really does have a
   * hairline that cannot be cut.
   */
  const sorted = samples.map((p) => p.width).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  // Half a stroke-width back from a free end is where the terminal stops and the
  // stroke starts. That is enough to clear both the extension added above and the
  // natural narrowing of a pointed terminal such as the apex of an A.
  const skipStart = freeStart ? Math.max(addedStart / scale, median * 0.6) : 0;
  const skipEnd = freeEnd ? Math.max(addedEnd / scale, median * 0.6) : 0;
  const body = samples.filter((p) => p.at >= skipStart - 1e-9 && p.at <= length - skipEnd + 1e-9);
  const widths = (body.length >= 2 ? body : samples).map((p) => p.width);

  let turn = 0;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    turn += normaliseAngle(((Math.atan2(b.ty, b.tx) - Math.atan2(a.ty, a.tx)) * 180) / Math.PI);
  }
  turn = (turn * Math.PI) / 180;

  // A straight stroke has no meaningful centre, so a fitted circle is believed only
  // when the ridge actually departs from its own chord.
  const first = samples[0];
  const last = samples[samples.length - 1];
  const chord = Math.hypot(last.x - first.x, last.y - first.y);
  let sag = 0;
  if (chord > 1e-9) {
    const ux = (last.x - first.x) / chord;
    const uy = (last.y - first.y) / chord;
    for (const s of samples) {
      sag = Math.max(sag, Math.abs((s.x - first.x) * uy - (s.y - first.y) * ux));
    }
  }

  let radius: number | null = null;
  if (closed || (chord > 0 && sag > Math.max(0.005, length * 0.025))) {
    const fit = fitCircle(samples);
    if (fit && Number.isFinite(fit.r) && fit.r < length * 10) radius = fit.r;
  }

  // The body width is taken from the middle of the stroke, where neither terminal
  // nor any junction is influencing it.
  const middle = samples.slice(
    Math.floor(samples.length * 0.3),
    Math.max(Math.floor(samples.length * 0.7), Math.floor(samples.length * 0.3) + 1),
  );
  const bodyWidth =
    middle.reduce((sum, s) => sum + s.width, 0) / Math.max(1, middle.length);

  return {
    kind: classify(samples, radius, turn),
    samples,
    startTerminal: freeStart ? measureTerminal(raster, samples, false, bodyWidth) : null,
    endTerminal: freeEnd ? measureTerminal(raster, samples, true, bodyWidth) : null,
    length,
    widthMin: Math.min(...widths),
    widthMax: Math.max(...widths),
    widthMean: widths.reduce((a, b) => a + b, 0) / widths.length,
    radius,
    turn,
    angle: normaliseAngle((Math.atan2(last.y - first.y, last.x - first.x) * 180) / Math.PI),
    closed,
    servesIndex: null,
  };
}

/**
 * Mark the short chains that finish a longer one as serifs.
 *
 * A serif, a foot and the spur on a G all look the same to the skeleton: a small
 * chain landing on a big one, right at its end. What separates them from a real
 * stroke — the crossbar of an A lands on the diagonals too — is where they land.
 * A crossbar lands in the middle of its strokes; a serif lands on the tip.
 */
function markSerifs(strokes: RawStroke[], chains: Chain[]): void {
  const nodesOf = (c: Chain): number[] => [c.startNode, c.endNode];

  strokes.forEach((stroke, i) => {
    if (stroke.kind === 'dot' || stroke.closed) return;
    const chain = chains[i];
    let bestParent = -1;
    let bestLength = 0;

    for (let j = 0; j < strokes.length; j++) {
      if (j === i) continue;
      const other = chains[j];
      const shared = nodesOf(chain).find(
        (nd) => nd !== -1 && (nodesOf(other).includes(nd) || other.through.some((t) => t.node === nd)),
      );
      if (shared === undefined) continue;
      if (strokes[j].length <= bestLength) continue;

      // How far along the other stroke the two meet, as a fraction of its length.
      const hit =
        other.startNode === shared
          ? 0
          : other.endNode === shared
            ? 1
            : (other.through.find((t) => t.node === shared)?.at ?? 0) / Math.max(1e-6, other.length);

      const nearEnd = Math.min(hit, 1 - hit) <= SERIF_END_ZONE;
      if (!nearEnd) continue;
      // Short both ways: shorter than the stroke it finishes, and no longer than a
      // serif can be, which is a small multiple of that stroke's own width.
      if (stroke.length > strokes[j].length * SERIF_LENGTH_RATIO) continue;
      if (stroke.length > strokes[j].widthMean * SERIF_WIDTH_SPAN) continue;

      bestParent = j;
      bestLength = strokes[j].length;
    }

    if (bestParent !== -1) {
      stroke.kind = 'serif';
      stroke.servesIndex = bestParent;
    }
  });
}

/* --------------------------------------------------------------------------
 * Entry point
 * ------------------------------------------------------------------------ */

const shapeCache = new WeakMap<Font, Map<string, GlyphShape>>();

const blankShape = (char: string): GlyphShape => ({
  char,
  box: { x: 0, y: 0, w: 0, h: 0 },
  strokes: [],
  junctions: [],
  counters: [],
  path: '',
  cutLength: 0,
  widthMin: 0,
  widthMax: 0,
  tightestRadius: null,
  blank: true,
});

/**
 * Take a letter apart into the cuts it is made of.
 *
 * Cached per font and character: the result is in em units, so it survives any change
 * of letter size, timber or tooling, and only a change of typeface throws it away.
 */
export function analyseGlyph(font: Font, char: string): GlyphShape {
  let perFont = shapeCache.get(font);
  if (!perFont) {
    perFont = new Map();
    shapeCache.set(font, perFont);
  }
  const hit = perFont.get(char);
  if (hit) return hit;

  const shape = computeShape(font, char) ?? blankShape(char);
  perFont.set(char, shape);
  return shape;
}

function computeShape(font: Font, char: string): GlyphShape | null {
  const glyph = font.charToGlyph(char);
  if (!glyph) return null;

  const path = glyph.getPath(0, 0, PATH_UNITS);
  const commands = path.commands as PathCommandLike[];
  const bounds = commandBounds(commands);
  if (!bounds || bounds.x2 - bounds.x1 <= 0 || bounds.y2 - bounds.y1 <= 0) return null;

  // getPath already gives y-down screen space, which is the convention everything
  // downstream of here uses too.
  const toEm = 1 / PATH_UNITS;
  const box: Rect = {
    x: bounds.x1 * toEm,
    y: bounds.y1 * toEm,
    w: (bounds.x2 - bounds.x1) * toEm,
    h: (bounds.y2 - bounds.y1) * toEm,
  };

  const rings = flattenCommands(commands).map((ring) =>
    ring.map((p) => ({ x: p.x * toEm, y: p.y * toEm })),
  );
  const raster = rasteriseOutlineMm(rings, box, { targetPx: 340, padPx: 8 });
  if (!raster) return null;

  const dist = distanceInside(raster.mask, raster.w, raster.h);
  const skeleton = mergeCloseNodes(
    traceSkeleton(thin(raster.mask, raster.w, raster.h), raster.w, raster.h, dist),
  );

  /**
   * Prune the twigs.
   *
   * A blunt stroke end genuinely forks — that is what the medial axis of a rectangle
   * does — and a serif forks it again, into arms that on a bracketed face sweep out
   * of the stem so smoothly that no angle rule can separate them from it afterwards.
   * None of that is a separate cut, so it comes off here. What is left of the serif
   * is the flare in the ink, which `measureTerminal` reads straight off the mask.
   *
   * The threshold is set by the fattest stroke in the letter rather than by the local
   * width, because the local width at the tip of a serif arm is tiny and would argue
   * for keeping it. A spur no longer than the letter's own stem is thick is part of a
   * stroke's ending; anything longer is a stroke in its own right, which keeps the
   * arms of an E, the crossbar of an A and the leg of an R while losing every serif,
   * foot and bracket.
   */
  let maxRadius = 0;
  for (const b of skeleton.branches) {
    for (const p of b.pts) if (p.r > maxRadius) maxRadius = p.r;
  }

  const pruned = pruneSkeleton(skeleton, (branch, reach) => {
    // Anything shorter than the letter's own stem is thick is part of a stroke's end
    // rather than a stroke.
    if (reach < Math.max(3, maxRadius * 1.5)) return true;

    // Between there and a little further out it depends on whether the twig tapers.
    // This is what separates a serif from a short arm, and length alone cannot: the
    // arms of a slab-serif r and the serif on a Roman I are much the same length. A
    // serif runs out to nothing, because its medial axis is heading for a corner of
    // the flare; an arm holds its width, because it is a stroke.
    if (reach >= maxRadius * 2.4) return false;
    const mean = branch.pts.reduce((sum, p) => sum + p.r, 0) / branch.pts.length;
    return mean < maxRadius * 0.5;
  });

  const chains = assembleChains(pruned);
  const strokes: RawStroke[] = [];
  const kept: Chain[] = [];

  const nodeDegree = new Map<number, number>();
  for (const b of pruned.branches) {
    nodeDegree.set(b.from, (nodeDegree.get(b.from) ?? 0) + 1);
    nodeDegree.set(b.to, (nodeDegree.get(b.to) ?? 0) + 1);
  }

  for (const chain of chains) {
    const pts = chainPoints(pruned, chain);
    const stroke = buildStroke(
      raster,
      pts,
      chain.closed,
      !chain.closed && (nodeDegree.get(chain.startNode) ?? 0) <= 1,
      !chain.closed && (nodeDegree.get(chain.endNode) ?? 0) <= 1,
    );
    if (!stroke) continue;
    // Below a fiftieth of an em there is nothing there but raster noise, and a
    // "stroke" shorter than it is wide is a crumb left at a crossing rather than
    // anything anyone would put a tool to.
    if (stroke.kind !== 'dot' && (stroke.length < 0.02 || stroke.length < stroke.widthMean * 0.9))
      continue;
    strokes.push(stroke);
    kept.push(chain);
  }

  markSerifs(strokes, kept);

  const junctions: Junction[] = [];
  const arms = new Map<number, number>();
  for (const b of pruned.branches) {
    arms.set(b.from, (arms.get(b.from) ?? 0) + 1);
    arms.set(b.to, (arms.get(b.to) ?? 0) + 1);
  }
  arms.forEach((count, id) => {
    if (count < 3) return;
    const node = pruned.nodes[id];
    let width = 0;
    for (const b of pruned.branches) {
      if (b.from !== id && b.to !== id) continue;
      const end = b.from === id ? b.pts[0] : b.pts[b.pts.length - 1];
      width = Math.max(width, (end.r * 2) / raster.scale);
    }
    junctions.push({
      x: raster.originX + node.x / raster.scale,
      y: raster.originY + node.y / raster.scale,
      width,
      arms: count,
    });
  });

  /**
   * Width figures for the letter as a whole.
   *
   * Taken from the strokes' own figures, which already exclude the pointed ends of
   * terminals, and only from strokes long enough to be strokes. Where two strokes
   * cross at a shallow angle the tracing sometimes leaves a short fragment beside the
   * crossing; it is real geometry but it is not a stroke, and letting it set the
   * letter's narrowest figure would report a hairline that nobody has to cut.
   */
  const substantial = strokes.filter((s) => s.kind !== 'dot' && s.length > box.h * 0.25);
  const bodyWidths = substantial.length ? substantial : strokes.filter((s) => s.kind !== 'dot');
  const radii = strokes
    .filter((s) => s.kind === 'curve')
    .map((s) => s.radius)
    .filter((r): r is number => r !== null && Number.isFinite(r));

  return {
    char,
    box,
    strokes,
    junctions,
    counters: findCounters(raster),
    path: path.toPathData(2),
    cutLength: strokes.reduce((sum, s) => sum + s.length, 0),
    widthMin: bodyWidths.length ? Math.min(...bodyWidths.map((s) => s.widthMin)) : 0,
    widthMax: bodyWidths.length ? Math.max(...bodyWidths.map((s) => s.widthMax)) : 0,
    tightestRadius: radii.length ? Math.min(...radii) : null,
    blank: false,
  };
}

/** Units per em of the stored outline path, for scaling it onto the workpiece. */
export const GLYPH_PATH_UNITS = PATH_UNITS;
