import { growMask } from './distanceTransform';

/**
 * Magic-wand selection over the uploaded photo.
 *
 * The pipeline a user actually experiences is: click the background (or hit
 * "Detect board"), flood out from there, close up the holes that grain and knots
 * punch through the mask, throw away stray blobs, then hand the biggest region on
 * for tracing.
 */

export interface WandOptions {
  /** 0–100. Roughly "how different can a pixel be and still count as the same colour". */
  tolerance: number;
  /** Restrict the fill to pixels reachable from the seed. Off selects every similar pixel. */
  contiguous: boolean;
  /**
   * Optional fence: only pixels set in this mask may be selected. This is what makes a
   * hand-drawn region useful — the user rules out the clutter round the workpiece once,
   * and every subsequent fill is physically unable to leak into it.
   */
  limit?: Uint8Array | null;
}

/**
 * How different two colours are, on a 0–1 scale.
 *
 * Deliberately not a plain RGB distance. A photograph of a workpiece nearly always
 * carries a lighting gradient — a vignette, a shadow across one end, a bright patch
 * under a lamp — so brightness varies a great deal *within* both the timber and the
 * surface it is sitting on. What actually separates the two is colour: bare wood is
 * strongly chromatic, a bench or a sheet of paper is close to neutral.
 *
 * Splitting into luma and chroma and then weighting luma down means a shadow across
 * the background no longer reads as a different material, while the timber stays
 * clearly distinct from it. On a shot with a heavy vignette this is the difference
 * between the selection stopping at the edge of the board and flooding across it.
 */
const LUMA_WEIGHT = 0.35;

function luma(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function colourDistance(
  r1: number,
  g1: number,
  b1: number,
  y1: number,
  r2: number,
  g2: number,
  b2: number,
  y2: number,
): number {
  const dy = y1 - y2;
  // Cb and Cr, without the usual scaling — only their difference matters here.
  const dcb = b1 - y1 - (b2 - y2);
  const dcr = r1 - y1 - (r2 - y2);
  void g1;
  void g2;
  return Math.min(1, Math.sqrt(LUMA_WEIGHT * dy * dy + dcb * dcb + dcr * dcr) / 255);
}

/**
 * Reduce the seed points to a small set of reference colours.
 *
 * Averaging them would be wrong: the whole point of sampling all the way round a
 * border is to capture a background that is *not* one flat colour, and an average
 * of a bright edge and a dark corner is a mid-tone that matches neither — and may
 * well match the workpiece instead. Keeping distinct references and accepting a
 * pixel that matches any of them handles an uneven background properly. They are
 * deduplicated so the per-pixel test stays down to a handful of comparisons.
 */
function referenceColours(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  seeds: Array<{ x: number; y: number }>,
  threshold: number,
): Float64Array {
  const MAX_REFS = 12;
  const refs: number[] = [];

  for (const s of seeds) {
    if (refs.length >= MAX_REFS * 4) break;
    const sx = Math.max(0, Math.min(w - 1, Math.round(s.x)));
    const sy = Math.max(0, Math.min(h - 1, Math.round(s.y)));
    const i = (sy * w + sx) * 4;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const y = luma(r, g, b);

    let duplicate = false;
    for (let k = 0; k < refs.length; k += 4) {
      if (colourDistance(r, g, b, y, refs[k], refs[k + 1], refs[k + 2], refs[k + 3]) < threshold * 0.5) {
        duplicate = true;
        break;
      }
    }
    if (!duplicate) refs.push(r, g, b, y);
  }
  return Float64Array.from(refs);
}

/** Scanline flood fill from one or more seeds. Returns a 0/1 mask. */
export function floodSelect(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  seeds: Array<{ x: number; y: number }>,
  opts: WandOptions,
): Uint8Array {
  const mask = new Uint8Array(w * h);
  const threshold = Math.max(0, Math.min(1, opts.tolerance / 100));
  if (!seeds.length) return mask;

  const refs = referenceColours(data, w, h, seeds, threshold);
  if (!refs.length) return mask;

  const limit = opts.limit ?? null;

  const similar = (idx: number) => {
    if (limit && !limit[idx]) return false;
    const p = idx * 4;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const y = luma(r, g, b);
    for (let k = 0; k < refs.length; k += 4) {
      if (colourDistance(r, g, b, y, refs[k], refs[k + 1], refs[k + 2], refs[k + 3]) <= threshold) {
        return true;
      }
    }
    return false;
  };

  if (!opts.contiguous) {
    for (let i = 0; i < w * h; i++) if (similar(i)) mask[i] = 1;
    return mask;
  }

  // Span-based flood fill: push spans rather than pixels so large flat regions
  // don't blow the stack on a 12-megapixel photo.
  const stack: number[] = [];
  for (const s of seeds) {
    const sx = Math.max(0, Math.min(w - 1, Math.round(s.x)));
    const sy = Math.max(0, Math.min(h - 1, Math.round(s.y)));
    if (similar(sy * w + sx) && !mask[sy * w + sx]) stack.push(sx, sy);
  }

  while (stack.length) {
    const y = stack.pop()!;
    const x = stack.pop()!;
    const row = y * w;
    if (mask[row + x]) continue;

    let left = x;
    while (left > 0 && !mask[row + left - 1] && similar(row + left - 1)) left--;
    let right = x;
    while (right < w - 1 && !mask[row + right + 1] && similar(row + right + 1)) right++;

    for (let i = left; i <= right; i++) mask[row + i] = 1;

    for (const ny of [y - 1, y + 1]) {
      if (ny < 0 || ny >= h) continue;
      const nrow = ny * w;
      let i = left;
      while (i <= right) {
        while (i <= right && (mask[nrow + i] || !similar(nrow + i))) i++;
        if (i > right) break;
        while (i <= right && !mask[nrow + i] && similar(nrow + i)) i++;
        // Seed from the right-hand end of the span; cheapest way to keep the stack shallow.
        stack.push(i - 1, ny);
      }
    }
  }

  return mask;
}

/** Anything enclosed by the mask but not reachable from the image border becomes part of it. */
export function fillHoles(mask: Uint8Array, w: number, h: number): Uint8Array {
  const outside = new Uint8Array(w * h);
  const stack: number[] = [];

  const push = (x: number, y: number) => {
    const i = y * w + x;
    if (!mask[i] && !outside[i]) {
      outside[i] = 1;
      stack.push(i);
    }
  };
  for (let x = 0; x < w; x++) {
    push(x, 0);
    push(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    push(0, y);
    push(w - 1, y);
  }

  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w;
    const y = (i / w) | 0;
    if (x > 0 && !mask[i - 1] && !outside[i - 1]) {
      outside[i - 1] = 1;
      stack.push(i - 1);
    }
    if (x < w - 1 && !mask[i + 1] && !outside[i + 1]) {
      outside[i + 1] = 1;
      stack.push(i + 1);
    }
    if (y > 0 && !mask[i - w] && !outside[i - w]) {
      outside[i - w] = 1;
      stack.push(i - w);
    }
    if (y < h - 1 && !mask[i + w] && !outside[i + w]) {
      outside[i + w] = 1;
      stack.push(i + w);
    }
  }

  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = mask[i] || !outside[i] ? 1 : 0;
  return out;
}

interface Components {
  label: Int32Array;
  size: number[];
  /** Whether each component has a pixel on the image border. */
  touchesEdge: boolean[];
}

/** Label every 4-connected region of the mask, recording size and whether it reaches the frame edge. */
function components(mask: Uint8Array, w: number, h: number): Components {
  const label = new Int32Array(w * h).fill(-1);
  const size: number[] = [];
  const touchesEdge: boolean[] = [];
  const stack: number[] = [];

  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || label[start] !== -1) continue;
    const id = size.length;
    let count = 0;
    let edge = false;
    stack.push(start);
    label[start] = id;
    while (stack.length) {
      const i = stack.pop()!;
      count++;
      const x = i % w;
      const y = (i / w) | 0;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) edge = true;
      if (x > 0 && mask[i - 1] && label[i - 1] === -1) {
        label[i - 1] = id;
        stack.push(i - 1);
      }
      if (x < w - 1 && mask[i + 1] && label[i + 1] === -1) {
        label[i + 1] = id;
        stack.push(i + 1);
      }
      if (y > 0 && mask[i - w] && label[i - w] === -1) {
        label[i - w] = id;
        stack.push(i - w);
      }
      if (y < h - 1 && mask[i + w] && label[i + w] === -1) {
        label[i + w] = id;
        stack.push(i + w);
      }
    }
    size.push(count);
    touchesEdge.push(edge);
  }
  return { label, size, touchesEdge };
}

function keepComponent(label: Int32Array, id: number): Uint8Array {
  const out = new Uint8Array(label.length);
  if (id < 0) return out;
  for (let i = 0; i < out.length; i++) out[i] = label[i] === id ? 1 : 0;
  return out;
}

/** Keep only the largest 4-connected region. Kills specks picked up by a loose tolerance. */
export function largestComponent(mask: Uint8Array, w: number, h: number): Uint8Array {
  const { label, size } = components(mask, w, h);
  let best = -1;
  let bestSize = 0;
  for (let id = 0; id < size.length; id++) {
    if (size[id] > bestSize) {
      bestSize = size[id];
      best = id;
    }
  }
  return keepComponent(label, best);
}

/**
 * Keep the largest region that does not touch the frame edge, falling back to the
 * largest region overall.
 *
 * This is the single most useful piece of knowledge about a workpiece photo: the piece
 * is framed, so it sits clear of all four edges, while every distraction that ruins an
 * automatic selection — the far side of the bench, a hand, a tool laid down beside it,
 * the floor beyond the table — runs off the side of the shot. Preferring an interior
 * blob picks the board out of a cluttered desk where "largest" alone picks the desk.
 *
 * The floor matters. Nobody photographs a workpiece so that it occupies one percent of
 * the shot, so anything smaller is a pen or a screw head that happens to be lying clear
 * of the edges — and handing that back as the outline is worse than admitting the
 * colour split failed and returning the big blob for the user to correct.
 */
const MIN_INTERIOR_FRACTION = 0.01;

export function largestInteriorComponent(mask: Uint8Array, w: number, h: number): Uint8Array {
  const { label, size, touchesEdge } = components(mask, w, h);
  const floor = w * h * MIN_INTERIOR_FRACTION;
  let best = -1;
  let bestSize = 0;
  let fallback = -1;
  let fallbackSize = 0;
  for (let id = 0; id < size.length; id++) {
    if (size[id] > fallbackSize) {
      fallbackSize = size[id];
      fallback = id;
    }
    if (!touchesEdge[id] && size[id] >= floor && size[id] > bestSize) {
      bestSize = size[id];
      best = id;
    }
  }
  return keepComponent(label, best >= 0 ? best : fallback);
}

export function invertMask(mask: Uint8Array): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) out[i] = mask[i] ? 0 : 1;
  return out;
}

export function unionMask(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i] || b[i] ? 1 : 0;
  return out;
}

export function subtractMask(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i] && !b[i] ? 1 : 0;
  return out;
}

export function maskCount(mask: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < mask.length; i++) n += mask[i];
  return n;
}

export interface CleanupOptions {
  /** Positive grows the selection in pixels, negative shrinks it. */
  feather: number;
  fillHoles: boolean;
  largestOnly: boolean;
}

export function cleanupMask(
  mask: Uint8Array,
  w: number,
  h: number,
  opts: CleanupOptions,
): Uint8Array {
  let out = mask;
  if (opts.fillHoles) out = fillHoles(out, w, h);
  if (opts.largestOnly) out = largestComponent(out, w, h);
  if (opts.feather) out = growMask(out, w, h, opts.feather);
  // Growing can reopen a hole at the boundary; close it again so tracing stays clean.
  if (opts.fillHoles && opts.feather) out = fillHoles(out, w, h);
  return out;
}

/**
 * One-click board detection.
 *
 * Samples a ring of pixels just inside the image border, treats those as
 * background, and returns the inverse. Works because a photo of a workpiece is
 * nearly always the piece against a contrasting surface, framed with a bit of
 * that surface visible all the way round.
 *
 * Pass `limit` — a rasterised hand-drawn region — to run the same idea inside a box or
 * lasso the user has drawn instead of the whole frame. On a cluttered bench that is the
 * difference between the outline finding the timber and the outline finding the desk:
 * the ring is then sampled just inside the drawn shape, so "background" means the few
 * millimetres of bench visible around the piece rather than everything in the photo.
 */
export function detectBoard(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  tolerance: number,
  limit?: Uint8Array | null,
): Uint8Array {
  const seeds = limit ? insideEdgeSeeds(limit, w, h) : frameSeeds(w, h);
  if (!seeds.length) return limit ? limit.slice() : new Uint8Array(w * h);

  const background = floodSelect(data, w, h, seeds, { tolerance, contiguous: true, limit });
  let board = invertMask(background);
  if (limit) for (let i = 0; i < board.length; i++) board[i] = board[i] && limit[i] ? 1 : 0;
  board = fillHoles(board, w, h);
  // Inside a drawn region the piece is expected to run right up to the fence, so the
  // interior-only preference would throw the whole thing away. Only apply it full-frame.
  const picked = limit ? largestComponent(board, w, h) : largestInteriorComponent(board, w, h);

  // A region drawn tight to the piece leaves no bench for the ring to sample, so
  // "background" comes back as the timber itself and the snap collapses to nothing.
  // Handing back the drawn shape is the honest answer there: it is what the user traced.
  if (limit && maskCount(picked) < maskCount(limit) * 0.05) return limit.slice();
  return picked;
}

/** A ring of seeds just inside the image border. */
function frameSeeds(w: number, h: number): Array<{ x: number; y: number }> {
  const inset = Math.max(1, Math.round(Math.min(w, h) * 0.01));
  const seeds: Array<{ x: number; y: number }> = [];
  const steps = 12;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    seeds.push({ x: inset + t * (w - 2 * inset), y: inset });
    seeds.push({ x: inset + t * (w - 2 * inset), y: h - 1 - inset });
    seeds.push({ x: inset, y: inset + t * (h - 2 * inset) });
    seeds.push({ x: w - 1 - inset, y: inset + t * (h - 2 * inset) });
  }
  return seeds;
}

/**
 * Seeds spread evenly around the inside edge of a mask.
 *
 * The seeds have to follow the shape the user drew, not its bounding box. A freehand
 * loop is wavy, so most of its bounding-box ring falls outside the loop — and since the
 * loop also fences the fill in, every one of those seeds is rejected and the fill never
 * starts at all. Walking the mask's own inner boundary keeps every seed legal whatever
 * shape was drawn, and collapses to the same ring a dragged rectangle would give.
 */
function insideEdgeSeeds(
  mask: Uint8Array,
  w: number,
  h: number,
  count = 48,
): Array<{ x: number; y: number }> {
  const edge: number[] = [];
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      if (!mask[i]) continue;
      const open =
        x === 0 ||
        y === 0 ||
        x === w - 1 ||
        y === h - 1 ||
        !mask[i - 1] ||
        !mask[i + 1] ||
        !mask[i - w] ||
        !mask[i + w];
      if (open) edge.push(i);
    }
  }
  if (!edge.length) return [];

  const seeds: Array<{ x: number; y: number }> = [];
  const stride = Math.max(1, Math.floor(edge.length / count));
  for (let k = 0; k < edge.length; k += stride) {
    seeds.push({ x: edge[k] % w, y: (edge[k] / w) | 0 });
  }
  return seeds;
}
