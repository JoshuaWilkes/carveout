/**
 * Exact Euclidean distance transform — Felzenszwalb & Huttenlocher's linear-time
 * lower-envelope algorithm, run once per axis.
 *
 * Two things in this app lean on it:
 *   1. the carving height field (depth at a point is a function of how far that
 *      point sits from the nearest glyph edge — which is exactly what a V-bit does), and
 *   2. circular erode/dilate on the selection mask, which is just a threshold on
 *      the distance field and avoids the blocky look of a square kernel.
 */

const INF = 1e20;

/** 1-D squared distance transform of the sampled function in `f`, written back into `f`. */
function edt1d(
  f: Float64Array,
  n: number,
  d: Float64Array,
  v: Int32Array,
  z: Float64Array,
): void {
  let k = 0;
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;

  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }

  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const dx = q - v[k];
    d[q] = dx * dx + f[v[k]];
  }
}

/**
 * Squared Euclidean distance transform of a 2-D field.
 * `f` holds 0 at seed pixels and INF elsewhere; result is written back into `f`.
 */
export function edt2d(f: Float64Array, w: number, h: number): void {
  const maxDim = Math.max(w, h);
  const col = new Float64Array(maxDim);
  const d = new Float64Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float64Array(maxDim + 1);

  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) col[y] = f[y * w + x];
    edt1d(col, h, d, v, z);
    for (let y = 0; y < h; y++) f[y * w + x] = d[y];
  }

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) col[x] = f[row + x];
    edt1d(col, w, d, v, z);
    for (let x = 0; x < w; x++) f[row + x] = d[x];
  }
}

/**
 * For every pixel inside `mask`, the distance in pixels to the nearest pixel
 * outside it. Outside pixels get 0. Pixels beyond the array border are treated
 * as outside, so a glyph running off the edge still gets a wall there.
 */
export function distanceInside(mask: Uint8Array, w: number, h: number): Float64Array {
  const f = new Float64Array(w * h);
  for (let i = 0; i < f.length; i++) f[i] = mask[i] ? INF : 0;
  edt2d(f, w, h);
  for (let i = 0; i < f.length; i++) f[i] = Math.sqrt(f[i]);
  return f;
}

/** Distance from each pixel to the nearest pixel that IS in the mask. */
export function distanceOutside(mask: Uint8Array, w: number, h: number): Float64Array {
  const f = new Float64Array(w * h);
  for (let i = 0; i < f.length; i++) f[i] = mask[i] ? 0 : INF;
  edt2d(f, w, h);
  for (let i = 0; i < f.length; i++) f[i] = Math.sqrt(f[i]);
  return f;
}

/** Circular erosion: keep pixels at least `radius` px from the mask boundary. */
export function erode(mask: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  if (radius <= 0) return mask;
  const dist = distanceInside(mask, w, h);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = dist[i] > radius ? 1 : 0;
  return out;
}

/** Circular dilation: add every pixel within `radius` px of the mask. */
export function dilate(mask: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  if (radius <= 0) return mask;
  const dist = distanceOutside(mask, w, h);
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = dist[i] <= radius ? 1 : 0;
  return out;
}

/** Positive radius grows the selection, negative shrinks it. */
export function growMask(mask: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  if (radius > 0) return dilate(mask, w, h, radius);
  if (radius < 0) return erode(mask, w, h, -radius);
  return mask;
}
