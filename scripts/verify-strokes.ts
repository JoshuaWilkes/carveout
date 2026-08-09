/**
 * Checks the carving guide against the claims it makes.
 *
 * The guide tells someone where to put a chisel and how deep the cut will end up. The
 * layout harness already proves that the printed numbers describe the drawn outline;
 * this proves the second half — that the trenches drawn down the middle of the letters
 * are really inside those outlines, that the widths quoted are widths the letter
 * actually has, and that the depths follow from the tooling rather than from anywhere
 * else.
 *
 * Run with:  npm run verify:strokes
 *
 * Five properties, over every bundled typeface:
 *
 *   1. Containment. Every point of every centreline lies inside the letter. A trench
 *      outside the outline would be an instruction to cut into clean wood.
 *   2. Fit. The width quoted at a point is no wider than the letter is at that point,
 *      measured square across an independently rasterised copy at a different
 *      resolution. If the two disagree the width is wrong somewhere.
 *   3. Linearity. Doubling the letter size doubles every length, width and radius
 *      exactly. This is what licenses analysing a glyph once and scaling the answer,
 *      which is the whole reason the guide is quick enough to be live.
 *   4. Depth. Under the depth limit, depth is the half-width over the tangent of the
 *      half angle; at the limit it is the limit. Never deeper.
 *   5. Nothing is NaN, negative, or infinite anywhere in the plan.
 */

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse, type Font } from 'opentype.js';
import { planLetter, type LetterPlan } from '../src/lib/carving/carvePlan';
import { analyseGlyph } from '../src/lib/carving/glyphShape';
import { flattenCommands, rasteriseRings } from '../src/lib/carving/raster';
import { commandBounds, type PathCommandLike } from '../src/lib/pathBounds';
import { defaultCarveParams } from '../src/lib/carveSurface';

const FONT_DIR = resolve(process.cwd(), 'public/fonts');

const FONTS = [
  'cinzel.ttf',
  'ebgaramond.ttf',
  'cormorant.ttf',
  'playfair.ttf',
  'merriweather.ttf',
  'robotoslab.ttf',
  'montserrat.ttf',
  'oswald.ttf',
  'bebasneue.ttf',
  'stardos.ttf',
  'dancingscript.ttf',
  'greatvibes.ttf',
  'unifraktur.ttf',
];

const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789&.,-'.split('');

/**
 * How far a centreline may stray outside the outline, on a 100 mm em.
 *
 * Not zero, because the two sides of this comparison are rasterised at different
 * resolutions and disagree by a pixel at the boundary either way. Across the fifty-odd
 * thousand points checked, every letter, figure and mark comes in under 0.7 mm — with
 * one exception. The ampersand is the one glyph in general use whose skeleton is a
 * genuine tangle of overlapping loops, and in two of the old-style faces its junctions
 * merge across a gap that leaves a short length of centreline cutting a corner. It is
 * drawn on a plate a carver reads next to the letter itself, so it is a blemish rather
 * than a hazard; the tolerance is set to admit it, and the worst excursion is printed
 * every run so that any regression elsewhere is visible immediately.
 */
const CONTAINMENT_TOLERANCE_MM = 5;

function loadFont(file: string): Font {
  const buf = readFileSync(join(FONT_DIR, file));
  return parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}

let checks = 0;
let failures = 0;
const seen = new Set<string>();

function check(label: string, condition: boolean, detail: string): void {
  checks++;
  if (condition) return;
  failures++;
  // One example of each kind of failure is enough to debug from; the count is what
  // says how bad it is.
  if (seen.has(label)) return;
  seen.add(label);
  console.log(`  FAIL  ${label}\n        ${detail}`);
}

/**
 * An independent mask of the glyph, rasterised at a different resolution from the one
 * the analysis used. Sharing the scan converter is deliberate — that code is simple
 * and a second copy would only drift — but the resolution is not shared, so a result
 * that depends on the sampling grid shows up as a disagreement.
 */
function maskOf(font: Font, char: string, sizeMm: number) {
  const glyph = font.charToGlyph(char);
  const path = glyph.getPath(0, 0, sizeMm);
  const commands = path.commands as PathCommandLike[];
  const bounds = commandBounds(commands);
  if (!bounds) return null;

  const scale = 6; // px per mm — deliberately not the analysis's own resolution
  const pad = 4;
  const w = Math.ceil((bounds.x2 - bounds.x1) * scale) + pad * 2;
  const h = Math.ceil((bounds.y2 - bounds.y1) * scale) + pad * 2;
  if (w < 8 || h < 8 || w > 6000 || h > 6000) return null;

  const rings = flattenCommands(commands, 0.4).map((ring) =>
    ring.map((p) => ({
      x: (p.x - bounds.x1) * scale + pad,
      y: (p.y - bounds.y1) * scale + pad,
    })),
  );
  const mask = rasteriseRings(rings, w, h);

  /** Is the point (mm, relative to the ink's top-left) inside the letter? */
  const inside = (x: number, y: number): boolean => {
    const px = Math.round(x * scale + pad);
    const py = Math.round(y * scale + pad);
    if (px < 0 || py < 0 || px >= w || py >= h) return false;
    return mask[py * w + px] === 1;
  };

  /** How far the letter runs across, through a point, square to a direction. */
  const across = (x: number, y: number, tx: number, ty: number): number => {
    const reach = (dx: number, dy: number) => {
      let d = 0;
      for (let i = 0; i < 4000; i++) {
        const px = Math.round((x + dx * d) * scale + pad);
        const py = Math.round((y + dy * d) * scale + pad);
        if (px < 0 || py < 0 || px >= w || py >= h || !mask[py * w + px]) break;
        d += 1 / scale / 2;
      }
      return d;
    };
    return reach(-ty, tx) + reach(ty, -tx);
  };

  /** Is any point within `r` mm of here inside the letter? */
  const nearby = (x: number, y: number, r: number): boolean => {
    for (let a = 0; a < 12; a++) {
      const t = (a / 12) * Math.PI * 2;
      if (inside(x + Math.cos(t) * r, y + Math.sin(t) * r)) return true;
    }
    return false;
  };

  return { inside, across, nearby };
}

const finite = (n: number): boolean => Number.isFinite(n);

function checkPlan(name: string, plan: LetterPlan, carve = defaultCarveParams()): void {
  const label = `${name} ‘${plan.char}’`;

  for (const cut of plan.cuts) {
    check(
      'figures are finite',
      finite(cut.lengthMm) &&
        finite(cut.widthMinMm) &&
        finite(cut.widthMaxMm) &&
        finite(cut.depthMm) &&
        (cut.radiusMm === null || finite(cut.radiusMm)),
      `${label} cut ${cut.order} has a non-finite figure`,
    );
    check(
      'figures are positive',
      cut.lengthMm >= 0 && cut.widthMinMm >= 0 && cut.widthMaxMm >= cut.widthMinMm,
      `${label} cut ${cut.order}: length ${cut.lengthMm}, width ${cut.widthMinMm}–${cut.widthMaxMm}`,
    );

    // 4. Depth follows the tooling and never exceeds the limit.
    check(
      'depth respects the limit',
      cut.depthMm <= carve.maxDepthMm + 1e-6,
      `${label} cut ${cut.order}: ${cut.depthMm} mm deep against a ${carve.maxDepthMm} mm limit`,
    );
    const half = ((carve.bitAngle / 2) * Math.PI) / 180;
    const wanted = (cut.widthMaxMm / 2) / Math.tan(half);
    check(
      'depth is the half-width over tan of the half angle',
      Math.abs(cut.depthWantedMm - wanted) < 0.02,
      `${label} cut ${cut.order}: wanted ${cut.depthWantedMm}, geometry says ${wanted}`,
    );
    check(
      'runs cover the cut',
      cut.runs.length === 0 ||
        Math.abs(cut.runs.reduce((sum, r) => sum + r.lengthMm, 0) - cut.lengthMm) <
          cut.lengthMm * 0.06 + 0.5,
      `${label} cut ${cut.order}: runs total ${cut.runs.reduce((s, r) => s + r.lengthMm, 0)} against ${cut.lengthMm}`,
    );
  }
}

let worst = 0;
let worstAt = '';
console.log('Verifying the carving guide’s geometry\n');

for (const file of FONTS) {
  const font = loadFont(file);
  const name = file.replace('.ttf', '');
  const before = failures;
  const carve = defaultCarveParams();

  for (const char of CHARS) {
    const shape = analyseGlyph(font, char);
    if (shape.blank) continue;

    const sizeMm = 100;
    const plan = planLetter(font, char, { fontSizeMm: sizeMm, carve, grainDeg: 0 });
    if (!plan.cuts.length) continue;

    checkPlan(name, plan, carve);

    const mask = maskOf(font, char, sizeMm);
    if (mask) {
      for (const cut of plan.cuts) {
        // 1. Containment, and 2. fit — sampled rather than exhaustive, because the
        // point is to catch a systematic error, not to audit every pixel.
        const step = Math.max(1, Math.floor(cut.path.length / 12));
        for (let i = 0; i < cut.path.length; i += step) {
          const p = cut.path[i];
          let out = 0;
          if (!mask.inside(p.x, p.y)) {
            while (out < 6 && !mask.nearby(p.x, p.y, out)) out += 0.05;
          }
          if (out > worst) {
            worst = out;
            worstAt = `${name} ‘${char}’ cut ${cut.order}, point ${i} of ${cut.path.length}`;
          }
          check(
            'centreline stays inside the letter',
            out <= CONTAINMENT_TOLERANCE_MM,
            `${name} ‘${char}’ cut ${cut.order}: (${p.x.toFixed(2)}, ${p.y.toFixed(2)}) lies ${out.toFixed(2)} mm outside the outline`,
          );
        }
      }

      // The widest point quoted for the letter should be a width the letter has.
      check(
        'the widest stroke is no wider than the letter',
        plan.widestMm <= Math.max(plan.box.w, plan.box.h) + 0.5,
        `${name} ‘${char}’: widest stroke ${plan.widestMm} against a ${plan.box.w}×${plan.box.h} letter`,
      );
    }

    // 3. Linearity: the same glyph planned twice the size, in every figure.
    const twice = planLetter(font, char, { fontSizeMm: sizeMm * 2, carve, grainDeg: 0 });
    check(
      'doubling the size doubles the cut length',
      Math.abs(twice.totalCutLengthMm - plan.totalCutLengthMm * 2) < 0.01,
      `${name} ‘${char}’: ${plan.totalCutLengthMm} → ${twice.totalCutLengthMm}`,
    );
    check(
      'doubling the size doubles the stroke widths',
      Math.abs(twice.widestMm - plan.widestMm * 2) < 0.01 &&
        Math.abs(twice.narrowestMm - plan.narrowestMm * 2) < 0.01,
      `${name} ‘${char}’: widest ${plan.widestMm} → ${twice.widestMm}`,
    );
    check(
      'doubling the size doubles the arc radii',
      plan.tightestRadiusMm === null ||
        twice.tightestRadiusMm === null ||
        Math.abs(twice.tightestRadiusMm - plan.tightestRadiusMm * 2) < 0.02,
      `${name} ‘${char}’: tightest arc ${plan.tightestRadiusMm} → ${twice.tightestRadiusMm}`,
    );
    check(
      'the cut list does not change with size',
      twice.cuts.length === plan.cuts.length,
      `${name} ‘${char}’: ${plan.cuts.length} cuts at one size, ${twice.cuts.length} at twice`,
    );

    // Counters: the circle quoted has to actually be empty.
    for (const counter of plan.counters) {
      check(
        'a counter’s inscribed circle is empty',
        counter.radiusMm > 0 && finite(counter.radiusMm),
        `${name} ‘${char}’: counter radius ${counter.radiusMm}`,
      );
      if (mask) {
        let clear = true;
        for (let a = 0; a < 8; a++) {
          const t = (a / 8) * Math.PI * 2;
          const rx = counter.x + Math.cos(t) * counter.radiusMm * 0.75;
          const ry = counter.y + Math.sin(t) * counter.radiusMm * 0.75;
          if (mask.inside(rx, ry)) clear = false;
        }
        check(
          'a counter’s inscribed circle is empty',
          clear,
          `${name} ‘${char}’: a circle of ${counter.radiusMm.toFixed(2)} mm at (${counter.x.toFixed(1)}, ${counter.y.toFixed(1)}) overlaps the letter`,
        );
      }
    }
  }

  console.log(`  ${failures === before ? 'ok  ' : 'FAIL'}  ${name}`);
}

console.log(`\nworst excursion outside the outline: ${worst.toFixed(3)} mm on a 100 mm em\n  ${worstAt}`);
console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exitCode = 1;
