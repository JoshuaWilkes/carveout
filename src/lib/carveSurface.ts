import { distanceInside, distanceOutside } from './distanceTransform';

/**
 * The carving preview.
 *
 * A real V-bit cuts deeper the further it gets from the edge of a stroke, which
 * means the depth at any point is a function of that point's distance from the
 * nearest edge of the letter. That is exactly a distance transform, so the preview
 * is built from real geometry rather than from a drop shadow: compute the distance
 * field, turn it into a depth in millimetres using the actual bit angle, take the
 * gradient to get surface normals, and light it.
 *
 * The consequence worth having is that moving the light behaves the way wood does —
 * one wall of each groove lights up while the opposite wall falls into shadow, and
 * the whole thing flips as the light swings past.
 *
 * Building the surface is the expensive half and only reruns when the lettering or
 * the tooling changes. Shading is a cheap per-pixel pass, so the light can move at
 * frame rate.
 */

export type CarveProfile = 'v' | 'u' | 'flat';
export type CarveMode = 'incised' | 'raised';

export interface CarveParams {
  profile: CarveProfile;
  /** Cut the letters in, or cut the background away and leave them proud. */
  mode: CarveMode;
  /** Included angle of the V bit in degrees — 60 and 90 are the common ones. */
  bitAngle: number;
  /** Depth the cut is allowed to reach, in mm. */
  maxDepthMm: number;
  /** Nose radius for the round profile, or the bevel width for the flat one, in mm. */
  radiusMm: number;
}

export const defaultCarveParams = (): CarveParams => ({
  profile: 'v',
  mode: 'incised',
  bitAngle: 60,
  maxDepthMm: 6,
  radiusMm: 3,
});

export interface LightParams {
  /** Radians. 0 puts the light to the right; increases anticlockwise on screen. */
  azimuth: number;
  /** Radians above the surface. */
  elevation: number;
  intensity: number;
  ambient: number;
  specular: number;
  shininess: number;
  /** How much a deep cut darkens on its own, standing in for occlusion. */
  occlusion: number;
}

export const defaultLight = (): LightParams => ({
  azimuth: (135 * Math.PI) / 180,
  elevation: (38 * Math.PI) / 180,
  intensity: 1.05,
  ambient: 0.34,
  specular: 0.22,
  shininess: 24,
  occlusion: 0.45,
});

export interface Surface {
  w: number;
  h: number;
  pxPerMm: number;
  /** Depth below the original face, in mm. */
  depth: Float32Array;
  maxDepth: number;
  nx: Float32Array;
  ny: Float32Array;
  nz: Float32Array;
  /** 0–1 coverage of the letterform, for tinting painted lettering. */
  letter: Float32Array;
  /** 0–1 coverage of the workpiece itself; everything else is background. */
  board: Float32Array;
}

export interface SurfaceInput {
  w: number;
  h: number;
  pxPerMm: number;
  /** Rasterised letterform coverage, 0–255. */
  letterAlpha: Uint8ClampedArray;
  /** Rasterised workpiece coverage, 0–255. */
  boardAlpha: Uint8ClampedArray;
}

/**
 * Depth in mm at a given distance from the nearest wall, for the chosen tooling.
 *
 * Shared with the carving guide, which needs the depth at the centre of a stroke —
 * where the distance to the wall is exactly the half-width. Two readings of one
 * number rather than two estimates of one thing.
 */
export function depthAt(distMm: number, params: CarveParams): number {
  const max = params.maxDepthMm;
  if (distMm <= 0) return 0;

  switch (params.profile) {
    case 'v': {
      const half = (Math.max(5, Math.min(179, params.bitAngle)) / 2) * (Math.PI / 180);
      const slope = 1 / Math.tan(half);
      return Math.min(distMm * slope, max);
    }
    case 'u': {
      const r = Math.max(0.05, params.radiusMm);
      const t = Math.min(distMm / r, 1);
      // Quarter-circle wall: vertical at the edge, flat at the bottom of the groove.
      return max * Math.sqrt(t * (2 - t));
    }
    case 'flat': {
      const bevel = Math.max(0.05, params.radiusMm);
      return max * Math.min(distMm / bevel, 1);
    }
  }
}

export function buildSurface(input: SurfaceInput, params: CarveParams): Surface {
  const { w, h, pxPerMm, letterAlpha, boardAlpha } = input;
  const n = w * h;
  const mmPerPx = 1 / pxPerMm;

  const letter = new Float32Array(n);
  const board = new Float32Array(n);
  const binary = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    letter[i] = letterAlpha[i] / 255;
    board[i] = boardAlpha[i] / 255;
    binary[i] = letterAlpha[i] >= 128 ? 1 : 0;
  }

  // Distance to the nearest wall, in pixels. Incised work measures outward from the
  // edge of a letter; relief work measures away from the letters into the ground.
  const raw =
    params.mode === 'incised' ? distanceInside(binary, w, h) : distanceOutside(binary, w, h);

  const depth = new Float32Array(n);
  let deepest = 0;
  for (let i = 0; i < n; i++) {
    let d = raw[i];
    if (d > 0) {
      // The rasteriser antialiases the edge; folding that coverage back into the
      // distance recovers sub-pixel edges without supersampling the whole field.
      const cov = params.mode === 'incised' ? letter[i] : 1 - letter[i];
      d = Math.max(0, d - 1 + cov);
    }
    const mm = depthAt(d * mmPerPx, params);
    depth[i] = mm;
    if (mm > deepest) deepest = mm;
  }

  // Surface height is -depth, so the normal is (∂depth/∂x, ∂depth/∂y, 1) normalised.
  const nx = new Float32Array(n);
  const ny = new Float32Array(n);
  const nz = new Float32Array(n);
  const inv2 = 1 / (2 * mmPerPx);

  for (let y = 0; y < h; y++) {
    const row = y * w;
    const up = y > 0 ? row - w : row;
    const down = y < h - 1 ? row + w : row;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const left = x > 0 ? i - 1 : i;
      const right = x < w - 1 ? i + 1 : i;
      const dx = (depth[right] - depth[left]) * inv2;
      const dy = (depth[down + x] - depth[up + x]) * inv2;
      const len = Math.hypot(dx, dy, 1);
      nx[i] = dx / len;
      ny[i] = dy / len;
      nz[i] = 1 / len;
    }
  }

  return { w, h, pxPerMm, depth, maxDepth: Math.max(deepest, 1e-6), nx, ny, nz, letter, board };
}

export interface ShadeOptions {
  light: LightParams;
  /** Photo of the workpiece, resampled to the surface size. Falls back to `woodColour`. */
  albedo: Uint8ClampedArray | null;
  /** Base timber colour used when there is no photo, as [r, g, b] 0–255. */
  woodColour: [number, number, number];
  /** Paint or stain applied to the lettering, as [r, g, b] 0–255. */
  letterColour: [number, number, number];
  /** 0 leaves bare timber in the cut, 1 covers it completely. */
  letterOpacity: number;
  /** Page colour shown outside the workpiece, as [r, g, b, a] 0–255. */
  background: [number, number, number, number];
}

export function shadeSurface(surface: Surface, opts: ShadeOptions, out: ImageData): void {
  const { w, h, depth, maxDepth, nx, ny, nz, letter, board } = surface;
  const px = out.data;
  const light = opts.light;

  const ce = Math.cos(light.elevation);
  // Image y runs downward, so the y component is negated to keep the azimuth
  // reading the way it looks on screen: 90° puts the light at the top.
  const lx = ce * Math.cos(light.azimuth);
  const ly = -ce * Math.sin(light.azimuth);
  const lz = Math.sin(light.elevation);

  // Half-vector against a viewer looking straight down the z axis.
  const hLen = Math.hypot(lx, ly, lz + 1);
  const hx = lx / hLen;
  const hy = ly / hLen;
  const hz = (lz + 1) / hLen;

  const [wr, wg, wb] = opts.woodColour;
  const [pr, pg, pb] = opts.letterColour;
  const [br, bg, bb, ba] = opts.background;
  const albedo = opts.albedo;
  const paint = Math.max(0, Math.min(1, opts.letterOpacity));
  const invMax = 1 / maxDepth;

  for (let i = 0; i < w * h; i++) {
    const cover = board[i];
    if (cover <= 0.002) {
      const o = i * 4;
      px[o] = br;
      px[o + 1] = bg;
      px[o + 2] = bb;
      px[o + 3] = ba;
      continue;
    }

    const ndl = nx[i] * lx + ny[i] * ly + nz[i] * lz;
    const diffuse = ndl > 0 ? ndl : 0;

    const ndh = nx[i] * hx + ny[i] * hy + nz[i] * hz;
    const spec = ndh > 0 ? light.specular * Math.pow(ndh, light.shininess) : 0;

    // Deeper cuts see less of the room, so they read darker.
    const ao = 1 - light.occlusion * (depth[i] * invMax);
    const lum = (light.ambient + light.intensity * diffuse) * ao;

    let r: number;
    let g: number;
    let b: number;
    if (albedo) {
      const a = i * 4;
      r = albedo[a];
      g = albedo[a + 1];
      b = albedo[a + 2];
    } else {
      r = wr;
      g = wg;
      b = wb;
    }

    const t = letter[i] * paint;
    if (t > 0) {
      r += (pr - r) * t;
      g += (pg - g) * t;
      b += (pb - b) * t;
    }

    r = r * lum + spec * 255;
    g = g * lum + spec * 255;
    b = b * lum + spec * 255;

    const o = i * 4;
    if (cover >= 0.998) {
      px[o] = r;
      px[o + 1] = g;
      px[o + 2] = b;
      px[o + 3] = 255;
    } else {
      // Feather the workpiece edge against the page.
      px[o] = br + (r - br) * cover;
      px[o + 1] = bg + (g - bg) * cover;
      px[o + 2] = bb + (b - bb) * cover;
      px[o + 3] = ba + (255 - ba) * cover;
    }
  }
}

/* ---------------------------------------------------------------------------
 * Procedural timber, for when no photo has been uploaded. It only has to read as
 * wood under raking light — the photo path is there when accuracy matters.
 * ------------------------------------------------------------------------- */

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function valueNoise(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi);
  const b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1);
  const d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm(x: number, y: number): number {
  let sum = 0;
  let amp = 0.5;
  let fx = x;
  let fy = y;
  for (let o = 0; o < 4; o++) {
    sum += valueNoise(fx, fy) * amp;
    fx *= 2.07;
    fy *= 2.03;
    amp *= 0.5;
  }
  return sum;
}

export interface WoodOptions {
  /** Direction the grain runs, in radians. 0 runs it along the width. */
  angle: number;
  /** Growth rings per 100 mm across the grain. */
  ringDensity: number;
  light: [number, number, number];
  dark: [number, number, number];
}

export const defaultWood = (): WoodOptions => ({
  angle: 0,
  ringDensity: 4,
  light: [206, 161, 105],
  dark: [128, 84, 44],
});

/**
 * Flat-sawn timber.
 *
 * Growth rings vary *across* the grain, not along it, and a slow warp along the
 * length is what produces the cathedral arches you see on a flat-sawn face. Sharp
 * ring edges stand in for dense late wood; a much finer, heavily stretched noise
 * adds the fibre streaks that catch the light between them.
 */
export function generateWoodAlbedo(
  w: number,
  h: number,
  pxPerMm: number,
  opts: WoodOptions,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  const ca = Math.cos(opts.angle);
  const sa = Math.sin(opts.angle);
  const ringScale = Math.max(0.2, opts.ringDensity) / 100;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const mx = x / pxPerMm;
      const my = y / pxPerMm;
      // `along` runs with the grain, `across` cuts the rings.
      const along = mx * ca + my * sa;
      const across = -mx * sa + my * ca;

      // Slow, large warp: this is what bends the rings into cathedral arches.
      const warp = (fbm(along * 0.006, across * 0.02) - 0.5) * 62;
      const rings = Math.sin((across + warp) * ringScale * Math.PI * 2);

      let t = 0.5 + 0.5 * rings;
      t = Math.pow(t, 2.6); // narrow dark bands, broad pale early wood
      // Fibre streaks, stretched hard along the grain.
      t += (fbm(along * 0.02, across * 3.1) - 0.5) * 0.3;
      t += (fbm(along * 0.35, across * 9) - 0.5) * 0.1;
      t = t < 0 ? 0 : t > 1 ? 1 : t;

      const i = (y * w + x) * 4;
      out[i] = opts.dark[0] + (opts.light[0] - opts.dark[0]) * t;
      out[i + 1] = opts.dark[1] + (opts.light[1] - opts.dark[1]) * t;
      out[i + 2] = opts.dark[2] + (opts.light[2] - opts.dark[2]) * t;
      out[i + 3] = 255;
    }
  }
  return out;
}
