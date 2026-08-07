/**
 * Checks the layout engine against the thing the whole app rests on: that the
 * numbers printed on the template describe the outline that will actually be
 * drawn, and that the lettering really does fit inside the area it was given.
 *
 * Run with:  npm run verify
 *
 * Every case is checked twice over — once against the layout's own reported
 * figures, and once against the bounding box opentype computes from the finished
 * glyph outlines. If those two ever disagree, the template is lying.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse, type Font } from 'opentype.js';
import { layoutText, layoutToPath, type TypographyOptions } from '../src/lib/textLayout';
import { defaultTypography } from '../src/lib/textLayout';
import { commandBounds, type PathCommandLike } from '../src/lib/pathBounds';
import type { Rect } from '../src/lib/geometry';

// Resolved from the working directory rather than import.meta.url, so it keeps
// working wherever the bundled copy of this script is written.
const FONT_DIR = resolve(process.cwd(), 'public/fonts');

function loadFont(file: string): Font {
  const buf = readFileSync(join(FONT_DIR, file));
  return parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}

let checks = 0;
let failures = 0;

function check(label: string, condition: boolean, detail: string): void {
  checks++;
  if (!condition) {
    failures++;
    console.log(`  FAIL  ${label}\n        ${detail}`);
  }
}

/**
 * Bounding box of the outlines the app will actually draw, in board millimetres.
 *
 * This measures the finished, positioned, scaled outline that getPath() emits,
 * whereas the layout engine works from unscaled per-glyph bounds and its own
 * arithmetic. So what is being checked is the whole chain — kerning, ligature
 * substitution, tracking, word gaps, alignment, justification, line stepping and
 * vertical placement — against the drawing that comes out the other end.
 *
 * The curve-extrema solver is shared with the app rather than reimplemented here;
 * that piece of maths is textbook, and duplicating it would only invite the two
 * copies to drift. Paths are built at the origin and translated afterwards so the
 * solve never sees a large page offset added to small extrema.
 */
function pathBounds(font: Font, layout: ReturnType<typeof layoutText>) {
  let x1 = Infinity;
  let y1 = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;

  for (const line of layout.lines) {
    for (const word of line.words) {
      const path = font.getPath(word.text, 0, 0, layout.fontSize, {
        kerning: true,
        letterSpacing: line.letterSpacing,
      });
      const b = commandBounds(
        path.commands as PathCommandLike[],
        layout.box.x + word.x,
        layout.box.y + line.baseline,
      );
      if (!b) continue;
      x1 = Math.min(x1, b.x1);
      y1 = Math.min(y1, b.y1);
      x2 = Math.max(x2, b.x2);
      y2 = Math.max(y2, b.y2);
    }
  }
  return Number.isFinite(x1) ? { x1, y1, x2, y2 } : null;
}

const BOXES: Rect[] = [
  { x: 15, y: 15, w: 270, h: 120 }, // a typical 300 × 150 sign
  { x: 0, y: 0, w: 90, h: 300 }, // tall and narrow
  { x: 40, y: 12, w: 620, h: 90 }, // long lintel
  { x: 5, y: 5, w: 55, h: 55 }, // a small square offcut
];

const TEXTS = [
  'THE WORKSHOP',
  'Waffle fig',
  'The Old\nBoat House',
  'Established 1923',
  'A',
  'Supercalifragilistic',
  'Peace &\nQuiet\nWithin',
  'one two three four five six seven eight nine ten eleven twelve',
];

const VARIANTS: Array<Partial<TypographyOptions>> = [
  { align: 'left', vAlign: 'top' },
  { align: 'center', vAlign: 'middle' },
  { align: 'right', vAlign: 'bottom' },
  { align: 'justify', vAlign: 'middle' },
  { align: 'justify', justifyLastLine: true, stretchSingleWords: true },
  { sizeMode: 'capHeight', capHeightMm: 18 },
  { letterSpacing: 0.18, lineHeight: 1.6 },
  { letterSpacing: -0.02, wordSpacing: 1.8, transform: 'none' },
];

const files = readdirSync(FONT_DIR).filter((f) => f.endsWith('.ttf'));
console.log(`Verifying ${files.length} fonts × ${TEXTS.length} texts × ${VARIANTS.length} settings × ${BOXES.length} areas\n`);

for (const file of files) {
  const font = loadFont(file);
  const name = file.replace('.ttf', '');
  const before = failures;

  for (const box of BOXES) {
    for (const text of TEXTS) {
      for (const variant of VARIANTS) {
        const opts: TypographyOptions = { ...defaultTypography(), text, ...variant };
        const layout = layoutText(font, box, opts);
        const where = `${name} "${text.replace(/\n/g, '⏎')}" ${opts.align}/${opts.vAlign} ${box.w}×${box.h}`;

        // 1. Auto-fit must not overflow the area it was given.
        if (opts.sizeMode === 'fit' && !layout.overflow) {
          for (const line of layout.lines) {
            if (line.empty) continue;
            check(
              where,
              line.inkLeft >= -0.02 && line.inkRight <= box.w + 0.02,
              `line ink ${line.inkLeft.toFixed(3)}…${line.inkRight.toFixed(3)} outside 0…${box.w}`,
            );
          }
          check(
            where,
            layout.blockHeight <= box.h + 0.02,
            `block height ${layout.blockHeight.toFixed(3)} > ${box.h}`,
          );
        }

        // 2. Reported geometry must match the outline that gets drawn.
        const bounds = pathBounds(font, layout);
        if (bounds) {
          const reportedLeft = box.x + layout.blockLeft;
          const reportedRight = reportedLeft + layout.blockWidth;
          const reportedTop = box.y + layout.blockTop;
          const reportedBottom = reportedTop + layout.blockHeight;
          // getPath() has already flipped the font's y-up outline into screen
          // coordinates, so the path bounds are directly comparable.
          const drawnTop = bounds.y1;
          const drawnBottom = bounds.y2;
          const tol = 0.01;
          check(
            where,
            Math.abs(bounds.x1 - reportedLeft) < tol && Math.abs(bounds.x2 - reportedRight) < tol,
            `horizontal: drawn ${bounds.x1.toFixed(3)}…${bounds.x2.toFixed(3)} vs reported ${reportedLeft.toFixed(3)}…${reportedRight.toFixed(3)}`,
          );
          check(
            where,
            Math.abs(drawnTop - reportedTop) < tol && Math.abs(drawnBottom - reportedBottom) < tol,
            `vertical: drawn ${drawnTop.toFixed(3)}…${drawnBottom.toFixed(3)} vs reported ${reportedTop.toFixed(3)}…${reportedBottom.toFixed(3)}`,
          );
        }

        // 3. Alignment must actually align.
        const inked = layout.lines.filter((l) => !l.empty);
        if (inked.length && !layout.overflow && opts.sizeMode === 'fit') {
          if (opts.align === 'left') {
            check(where, Math.abs(Math.min(...inked.map((l) => l.inkLeft))) < 0.01, 'left edge not flush');
          }
          if (opts.align === 'right') {
            check(
              where,
              Math.abs(Math.max(...inked.map((l) => l.inkRight)) - box.w) < 0.01,
              'right edge not flush',
            );
          }
          if (opts.align === 'center') {
            for (const l of inked) {
              check(
                where,
                Math.abs(l.inkLeft - (box.w - l.inkWidth) / 2) < 0.01,
                `line "${l.text}" not centred`,
              );
            }
          }
          if (opts.align === 'justify') {
            for (const l of inked) {
              const shouldFill = !l.lastOfPara || opts.justifyLastLine;
              if (!shouldFill) continue;
              if (l.words.length < 2) {
                // A lone word can only be stretched if it has gaps between glyphs
                // to stretch; a single letter has none and stays as it is.
                if (!opts.stretchSingleWords) continue;
                if ((l.words[0]?.glyphs.length ?? 0) < 2) continue;
              }
              check(
                where,
                Math.abs(l.inkWidth - box.w) < 0.05,
                `justified line "${l.text}" spans ${l.inkWidth.toFixed(3)} not ${box.w}`,
              );
            }
          }
        }

        // 4. The exported path must be non-empty whenever there is text.
        if (text.trim() && !layout.lines.every((l) => l.empty)) {
          check(where, layoutToPath(font, layout).length > 0, 'empty path data');
        }
      }
    }
  }

  console.log(`  ${failures === before ? 'ok  ' : 'FAIL'}  ${name}`);
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
