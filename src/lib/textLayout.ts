import type { Font } from 'opentype.js';
import { metricsOf, type FontMetrics } from './fonts';
import type { Rect } from './geometry';
import { commandBounds, type PathCommandLike } from './pathBounds';

/**
 * Line breaking, fitting and justification.
 *
 * This is the part that behaves like a word processor. Text is measured in em
 * units once and cached, which makes width exactly proportional to font size and
 * turns "what size fits this board?" into a binary search that costs almost
 * nothing. Lines are broken greedily, left to right, the same way a word processor
 * does it, then positioned according to the chosen alignment.
 *
 * Two rules the whole module holds to, because the output is a template someone
 * will measure with a rule and mark out by hand:
 *
 *   - Positions are computed here, and the glyph outlines are drawn from those same
 *     positions using the same kerning opentype.js applies. The rendered result
 *     cannot drift from the reported numbers.
 *   - Vertical and horizontal extents come from real glyph bounding boxes, not from
 *     the font's nominal ascender and descender, so "the text is 41.2 mm tall"
 *     describes the ink that will actually be on the board.
 */

export type Align = 'left' | 'center' | 'right' | 'justify';
export type VAlign = 'top' | 'middle' | 'bottom';
export type SizeMode = 'fit' | 'capHeight';
export type TextTransform = 'none' | 'upper' | 'lower' | 'title';

export interface TypographyOptions {
  text: string;
  align: Align;
  vAlign: VAlign;
  /** Baseline-to-baseline distance, as a multiple of the em size. */
  lineHeight: number;
  /** Tracking between glyphs, in em. */
  letterSpacing: number;
  /** Multiplier on the font's natural word space. */
  wordSpacing: number;
  sizeMode: SizeMode;
  /** Target capital height in mm, used when sizeMode is 'capHeight'. */
  capHeightMm: number;
  transform: TextTransform;
  /** Justify the final line of each paragraph too — normal for signage, not for prose. */
  justifyLastLine: boolean;
  /** When a justified line holds one word, spread its letters to fill the measure. */
  stretchSingleWords: boolean;
  /** Bounds for the automatic fit, in mm of em size. */
  minSizeMm: number;
  maxSizeMm: number;
}

export const defaultTypography = (): TypographyOptions => ({
  text: 'THE\nWORKSHOP',
  align: 'center',
  vAlign: 'middle',
  lineHeight: 1.25,
  letterSpacing: 0.02,
  wordSpacing: 1,
  sizeMode: 'fit',
  capHeightMm: 25,
  transform: 'upper',
  justifyLastLine: false,
  stretchSingleWords: true,
  minSizeMm: 2,
  maxSizeMm: 600,
});

export interface GlyphPlacement {
  char: string;
  /** Pen position, in mm from the text box's left edge. */
  x: number;
  advance: number;
  /** Ink extents in mm from the text box's left edge; equal when the glyph is blank. */
  inkLeft: number;
  inkRight: number;
}

export interface LaidOutWord {
  text: string;
  /** Pen origin, in mm from the text box's left edge. */
  x: number;
  /** Advance width in mm, excluding any trailing letter spacing. */
  width: number;
  inkLeft: number;
  inkRight: number;
  glyphs: GlyphPlacement[];
}

export interface LaidOutLine {
  index: number;
  text: string;
  words: LaidOutWord[];
  /** Baseline distance from the top edge of the text box, in mm. */
  baseline: number;
  /** Ink extents across the whole line, in mm from the box's left edge. */
  inkLeft: number;
  inkRight: number;
  inkWidth: number;
  /** Top and bottom of the line's ink, in mm from the box's top edge. */
  inkTop: number;
  inkBottom: number;
  /** Where a flat-topped capital reaches on this line — the practical marking-out line. */
  capTop: number;
  /** Space advance between words on this line, in mm. */
  wordGap: number;
  /** Letter spacing applied to this line, in em (base plus any justification spread). */
  letterSpacing: number;
  lastOfPara: boolean;
  empty: boolean;
}

export interface Layout {
  lines: LaidOutLine[];
  /** Chosen em size, in mm. */
  fontSize: number;
  capHeightMm: number;
  xHeightMm: number;
  /** Baseline-to-baseline distance, in mm. */
  lineStepMm: number;
  /** Ink bounds of the whole block, in mm from the text box's top-left corner. */
  blockLeft: number;
  blockTop: number;
  blockWidth: number;
  blockHeight: number;
  box: Rect;
  overflow: boolean;
  overflowReason: string | null;
  metrics: FontMetrics;
}

/** A glyph as positioned inside its word, all values in em. */
interface WordGlyph {
  char: string;
  /** Pen offset from the word origin, including kerning. */
  pen: number;
  advance: number;
  /** Ink extents measured from the word origin. */
  x1: number;
  x2: number;
  hasInk: boolean;
}

interface WordBase {
  glyphs: WordGlyph[];
  /** Kerned pen advance in em, with no letter spacing applied. */
  advance: number;
  /** Vertical ink extents in em relative to the baseline. */
  y1: number;
  y2: number;
  hasInk: boolean;
}

/** Horizontal ink extents of a run, in em from its origin. */
interface Extent {
  left: number;
  right: number;
}

const EPS = 1e-6;

/**
 * Per-font measurement cache. Everything is held in em, so changing the size never
 * invalidates it — only changing the font does.
 */
class Measurer {
  readonly font: Font;
  readonly metrics: FontMetrics;
  private readonly upm: number;
  private readonly words = new Map<string, WordBase>();
  private readonly extents = new Map<string, Extent>();
  readonly spaceAdvance: number;

  constructor(font: Font) {
    this.font = font;
    this.metrics = metricsOf(font);
    this.upm = font.unitsPerEm;
    this.spaceAdvance = this.word(' ').advance;
  }

  /**
   * Measure a word by running opentype's own glyph walk — the very function
   * getPath() uses to build the outline. Going through forEachGlyph rather than
   * stepping characters by hand means ligature substitution and GPOS kerning are
   * accounted for identically in the numbers and in the drawing, which is the
   * whole basis for trusting the measurements printed on the template.
   */
  word(text: string): WordBase {
    const hit = this.words.get(text);
    if (hit) return hit;

    const upm = this.upm;
    const glyphs: WordGlyph[] = [];
    let y1 = Infinity;
    let y2 = -Infinity;
    let anyInk = false;

    const advance = this.font.forEachGlyph(text, 0, 0, 1, { kerning: true }, (glyph, gx) => {
      // Measured from the outline itself rather than via glyph.getBoundingBox();
      // see pathBounds.ts for why the library's own answer cannot be trusted here.
      const box = commandBounds(glyph.path.commands as PathCommandLike[]);
      const gx1 = box ? box.x1 / upm : 0;
      const gx2 = box ? box.x2 / upm : 0;
      const gy1 = box ? box.y1 / upm : 0;
      const gy2 = box ? box.y2 / upm : 0;
      const hasInk = box !== null && (gx2 > gx1 || gy2 > gy1);

      glyphs.push({
        char: glyph.unicode !== undefined ? String.fromCodePoint(glyph.unicode) : (glyph.name ?? ''),
        pen: gx,
        advance: (glyph.advanceWidth ?? 0) / upm,
        x1: gx + gx1,
        x2: gx + gx2,
        hasInk,
      });

      if (hasInk) {
        y1 = Math.min(y1, gy1);
        y2 = Math.max(y2, gy2);
        anyInk = true;
      }
    });

    const out: WordBase = {
      glyphs,
      advance,
      y1: anyInk ? y1 : 0,
      y2: anyInk ? y2 : 0,
      hasInk: anyInk,
    };
    this.words.set(text, out);
    return out;
  }

  /** Advance of a word in em with tracking applied, excluding the trailing gap. */
  advanceOf(text: string, letterSpacing: number): number {
    const base = this.word(text);
    return base.advance + letterSpacing * Math.max(0, base.glyphs.length - 1);
  }

  /**
   * Where the ink of a word actually starts and stops.
   *
   * This is not the advance width, and on the faces that suit carving the
   * difference is not academic: a Cinzel W overhangs its advance by 0.03 em on
   * each side and a Great Vibes K by nearly half an em. Fitting by advance width
   * would put those serifs and swashes over the edge of the board.
   */
  inkExtent(text: string, letterSpacing: number): Extent {
    const key = `${letterSpacing.toFixed(6)} ${text}`;
    const hit = this.extents.get(key);
    if (hit) return hit;

    const base = this.word(text);
    let left = Infinity;
    let right = -Infinity;
    base.glyphs.forEach((g, i) => {
      if (!g.hasInk) return;
      // Tracking is applied after each glyph, so glyph i shifts by i × spacing.
      const shift = i * letterSpacing;
      left = Math.min(left, g.x1 + shift);
      right = Math.max(right, g.x2 + shift);
    });

    const out: Extent = base.hasInk ? { left, right } : { left: 0, right: 0 };
    this.extents.set(key, out);
    return out;
  }
}

const measurers = new WeakMap<Font, Measurer>();

function measurerFor(font: Font): Measurer {
  let m = measurers.get(font);
  if (!m) {
    m = new Measurer(font);
    measurers.set(font, m);
  }
  return m;
}

function applyTransform(text: string, transform: TextTransform): string {
  switch (transform) {
    case 'upper':
      return text.toUpperCase();
    case 'lower':
      return text.toLowerCase();
    case 'title':
      return text.replace(
        /\p{L}[\p{L}\p{M}'’]*/gu,
        (w) => w[0].toUpperCase() + w.slice(1).toLowerCase(),
      );
    default:
      return text;
  }
}

interface RawLine {
  words: string[];
  lastOfPara: boolean;
  /** Ink extents in em from the pen origin, at the natural word gap. */
  inkLeft: number;
  inkRight: number;
  inkWidth: number;
}

/** Ink extents of a run of words laid out at a given gap, in em from the pen origin. */
function lineExtent(m: Measurer, words: string[], ls: number, gap: number): Extent {
  let pen = 0;
  let left = Infinity;
  let right = -Infinity;
  words.forEach((word, i) => {
    if (m.word(word).hasInk) {
      const e = m.inkExtent(word, ls);
      left = Math.min(left, pen + e.left);
      right = Math.max(right, pen + e.right);
    }
    pen += m.advanceOf(word, ls);
    if (i < words.length - 1) pen += gap;
  });
  return left === Infinity ? { left: 0, right: 0 } : { left, right };
}

/**
 * Find the word gap that makes a line's ink span the measure exactly.
 * Ink width rises monotonically with the gap, so a bisection lands on it without
 * having to reason about which glyph happens to be the rightmost.
 */
function solveGap(m: Measurer, words: string[], ls: number, target: number, natural: number): number {
  const at = (gap: number) => {
    const e = lineExtent(m, words, ls, gap);
    return e.right - e.left;
  };
  // Already too wide to justify — leave it alone and let the overflow warning speak.
  if (at(natural) >= target) return natural;
  let lo = natural;
  let hi = natural + target;
  for (let i = 0; i < 44; i++) {
    const mid = (lo + hi) / 2;
    if (at(mid) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Same idea, but spreading a single word's letters instead of its word gaps. */
function solveSpread(m: Measurer, word: string, ls: number, target: number): number {
  const at = (spacing: number) => {
    const e = m.inkExtent(word, spacing);
    return e.right - e.left;
  };
  if (at(ls) >= target) return ls;
  let lo = ls;
  let hi = ls + target;
  for (let i = 0; i < 44; i++) {
    const mid = (lo + hi) / 2;
    if (at(mid) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Split a word that cannot fit the measure on its own, one line's worth at a time. */
function breakLongWord(m: Measurer, word: string, measure: number, ls: number): string[] {
  const inkWidth = (s: string) => {
    const e = m.inkExtent(s, ls);
    return e.right - e.left;
  };
  const chunks: string[] = [];
  let cur = '';
  for (const ch of Array.from(word)) {
    const next = cur + ch;
    if (cur && inkWidth(next) > measure + EPS) {
      chunks.push(cur);
      cur = ch;
    } else {
      cur = next;
    }
  }
  if (cur) chunks.push(cur);
  return chunks.length ? chunks : [word];
}

/**
 * Greedy line breaking against a measure expressed in em — the same left-to-right,
 * take-it-or-break-it rule a word processor uses, but tested against the ink rather
 * than the advance width so nothing overhangs the board.
 */
function wrap(
  m: Measurer,
  text: string,
  measure: number,
  ls: number,
  wordSpacing: number,
): RawLine[] {
  const spaceEm = m.spaceAdvance * wordSpacing + ls;
  const lines: RawLine[] = [];

  for (const para of text.split('\n')) {
    const words = para.split(/[ \t]+/).filter((w) => w.length > 0);
    if (!words.length) {
      lines.push({ words: [], lastOfPara: true, inkLeft: 0, inkRight: 0, inkWidth: 0 });
      continue;
    }

    // Running state for the line under construction, so testing a candidate word
    // costs O(1) rather than re-measuring everything before it.
    let cur: string[] = [];
    let pen = 0;
    let left = Infinity;
    let right = -Infinity;

    const reset = () => {
      cur = [];
      pen = 0;
      left = Infinity;
      right = -Infinity;
    };

    const flush = (lastOfPara: boolean) => {
      const has = left !== Infinity;
      lines.push({
        words: cur,
        lastOfPara,
        inkLeft: has ? left : 0,
        inkRight: has ? right : 0,
        inkWidth: has ? right - left : 0,
      });
      reset();
    };

    const widthWith = (word: string) => {
      const start = cur.length ? pen + spaceEm : 0;
      const e = m.inkExtent(word, ls);
      const l = Math.min(left, start + e.left);
      const r = Math.max(right, start + e.right);
      return r - l;
    };

    const add = (word: string) => {
      const start = cur.length ? pen + spaceEm : 0;
      if (m.word(word).hasInk) {
        const e = m.inkExtent(word, ls);
        left = Math.min(left, start + e.left);
        right = Math.max(right, start + e.right);
      }
      pen = start + m.advanceOf(word, ls);
      cur.push(word);
    };

    for (const word of words) {
      if (cur.length && widthWith(word) > measure + EPS) flush(false);

      if (!cur.length && widthWith(word) > measure + EPS) {
        // Too long to fit a line on its own: split it across lines by character.
        const chunks = breakLongWord(m, word, measure, ls);
        for (let i = 0; i < chunks.length - 1; i++) {
          add(chunks[i]);
          flush(false);
        }
        add(chunks[chunks.length - 1]);
      } else {
        add(word);
      }
    }
    flush(true);
  }

  return lines;
}

/** Vertical ink extent of a wrapped line, in em relative to its baseline. */
function lineInkY(m: Measurer, line: RawLine): { top: number; bottom: number } {
  let top = 0;
  let bottom = 0;
  let any = false;
  for (const word of line.words) {
    const base = m.word(word);
    if (!base.hasInk) continue;
    top = any ? Math.max(top, base.y2) : base.y2;
    bottom = any ? Math.min(bottom, base.y1) : base.y1;
    any = true;
  }
  return any ? { top, bottom } : { top: 0, bottom: 0 };
}

/** Height in em from the top of the first line's ink to the bottom of the last line's. */
function blockHeightEm(m: Measurer, lines: RawLine[], lineHeight: number): number {
  if (!lines.length) return 0;
  const first = lineInkY(m, lines[0]);
  const last = lineInkY(m, lines[lines.length - 1]);
  return first.top + (lines.length - 1) * lineHeight - last.bottom;
}

const widestLineEm = (lines: RawLine[]): number =>
  lines.reduce((widest, l) => Math.max(widest, l.inkWidth), 0);

export function layoutText(font: Font, box: Rect, opts: TypographyOptions): Layout {
  const m = measurerFor(font);
  const text = applyTransform(opts.text, opts.transform);
  const ls = opts.letterSpacing;
  const hasContent = text.trim().length > 0;
  let overflowReason: string | null = null;

  // --- choose the size ----------------------------------------------------
  let size: number;
  if (opts.sizeMode === 'capHeight') {
    const capEm = m.metrics.capHeight / m.metrics.unitsPerEm;
    size = capEm > 0 ? opts.capHeightMm / capEm : opts.capHeightMm;
  } else {
    const lo0 = Math.max(0.1, opts.minSizeMm);
    const hi0 = Math.max(lo0 + 0.1, opts.maxSizeMm);

    const fits = (s: number) => {
      const lines = wrap(m, text, box.w / s, ls, opts.wordSpacing);
      if (widestLineEm(lines) * s > box.w + EPS) return false;
      return blockHeightEm(m, lines, opts.lineHeight) * s <= box.h + EPS;
    };

    if (!hasContent) {
      size = lo0;
    } else if (!fits(lo0)) {
      // Even the smallest permitted size spills. Lay it out anyway and say so,
      // rather than quietly producing a template that doesn't match the board.
      size = lo0;
      overflowReason = 'Will not fit the area even at the minimum size';
    } else {
      let lo = lo0;
      let hi = hi0;
      for (let i = 0; i < 48 && hi - lo > 0.005; i++) {
        const mid = (lo + hi) / 2;
        if (fits(mid)) lo = mid;
        else hi = mid;
      }
      size = lo;
    }
  }

  // --- break lines at that size -------------------------------------------
  const rawLines = wrap(m, text, box.w / size, ls, opts.wordSpacing);
  const blockH = blockHeightEm(m, rawLines, opts.lineHeight) * size;
  const lineStep = opts.lineHeight * size;
  const capMm = (m.metrics.capHeight / m.metrics.unitsPerEm) * size;

  if (!overflowReason && hasContent) {
    const widest = widestLineEm(rawLines) * size;
    if (widest > box.w + 0.01) {
      overflowReason = `Longest line overhangs the area by ${(widest - box.w).toFixed(1)} mm`;
    } else if (blockH > box.h + 0.01) {
      overflowReason = `Text block is ${(blockH - box.h).toFixed(1)} mm taller than the area`;
    }
  }

  const firstInk = rawLines.length ? lineInkY(m, rawLines[0]) : { top: 0, bottom: 0 };
  const blockTop =
    opts.vAlign === 'top' ? 0 : opts.vAlign === 'bottom' ? box.h - blockH : (box.h - blockH) / 2;
  const firstBaseline = blockTop + firstInk.top * size;

  // --- place words and glyphs ---------------------------------------------
  const lines: LaidOutLine[] = [];
  let blockLeft = Infinity;
  let blockRight = -Infinity;

  const spaceEm = m.spaceAdvance * opts.wordSpacing + ls;
  const measureEm = box.w / size;

  rawLines.forEach((raw, i) => {
    const baseline = firstBaseline + i * lineStep;
    const ink = lineInkY(m, raw);
    const count = raw.words.length;

    let gapEm = spaceEm;
    let lineLetterSpacing = ls;
    let extent: Extent = { left: raw.inkLeft, right: raw.inkRight };

    const shouldJustify =
      opts.align === 'justify' && count > 0 && (!raw.lastOfPara || opts.justifyLastLine);

    if (shouldJustify) {
      if (count > 1) {
        gapEm = solveGap(m, raw.words, ls, measureEm, spaceEm);
        extent = lineExtent(m, raw.words, ls, gapEm);
      } else if (opts.stretchSingleWords && m.word(raw.words[0]).glyphs.length > 1) {
        lineLetterSpacing = solveSpread(m, raw.words[0], ls, measureEm);
        extent = m.inkExtent(raw.words[0], lineLetterSpacing);
      }
    }

    // Positioning works on the ink, not on the advance box, so a line that reads as
    // centred on screen is centred by the numbers on the template too — and a
    // justified line's first and last marks land exactly on the margins.
    const inkWidthMm = (extent.right - extent.left) * size;
    let penStart = -extent.left * size;
    if (!shouldJustify) {
      if (opts.align === 'center') penStart += (box.w - inkWidthMm) / 2;
      else if (opts.align === 'right') penStart += box.w - inkWidthMm;
    }
    const gap = gapEm * size;

    const words: LaidOutWord[] = [];
    let pen = penStart;
    let lineInkLeft = Infinity;
    let lineInkRight = -Infinity;

    for (const wordText of raw.words) {
      const base = m.word(wordText);
      const spread = lineLetterSpacing * size;
      const glyphs: GlyphPlacement[] = [];
      let wInkLeft = Infinity;
      let wInkRight = -Infinity;

      base.glyphs.forEach((g, gi) => {
        // opentype.js adds letter spacing after each glyph, so glyph gi shifts by gi * spread.
        const shift = gi * spread;
        const inkLeft = pen + g.x1 * size + shift;
        const inkRight = pen + g.x2 * size + shift;
        glyphs.push({
          char: g.char,
          x: pen + g.pen * size + shift,
          advance: g.advance * size,
          inkLeft,
          inkRight,
        });
        if (g.hasInk) {
          wInkLeft = Math.min(wInkLeft, inkLeft);
          wInkRight = Math.max(wInkRight, inkRight);
        }
      });

      const width = base.advance * size + spread * Math.max(0, base.glyphs.length - 1);
      const hasInk = wInkRight > -Infinity;

      words.push({
        text: wordText,
        x: pen,
        width,
        inkLeft: hasInk ? wInkLeft : pen,
        inkRight: hasInk ? wInkRight : pen,
        glyphs,
      });
      if (hasInk) {
        lineInkLeft = Math.min(lineInkLeft, wInkLeft);
        lineInkRight = Math.max(lineInkRight, wInkRight);
      }
      pen += width + gap;
    }

    const empty = count === 0 || lineInkLeft === Infinity;
    const inkLeft = empty ? penStart : lineInkLeft;
    const inkRight = empty ? penStart : lineInkRight;

    if (!empty) {
      blockLeft = Math.min(blockLeft, inkLeft);
      blockRight = Math.max(blockRight, inkRight);
    }

    lines.push({
      index: i,
      text: raw.words.join(' '),
      words,
      baseline,
      inkLeft,
      inkRight,
      inkWidth: inkRight - inkLeft,
      inkTop: baseline - ink.top * size,
      inkBottom: baseline - ink.bottom * size,
      capTop: baseline - capMm,
      wordGap: gap,
      letterSpacing: lineLetterSpacing,
      lastOfPara: raw.lastOfPara,
      empty: count === 0,
    });
  });

  return {
    lines,
    fontSize: size,
    capHeightMm: capMm,
    xHeightMm: (m.metrics.xHeight / m.metrics.unitsPerEm) * size,
    lineStepMm: lineStep,
    blockLeft: blockLeft === Infinity ? 0 : blockLeft,
    blockTop,
    blockWidth: blockRight === -Infinity ? 0 : blockRight - blockLeft,
    blockHeight: blockH,
    box,
    overflow: overflowReason !== null,
    overflowReason,
    metrics: m.metrics,
  };
}

/**
 * Glyph outlines for a laid-out block, in board millimetres.
 * Built from the positions computed above, so the drawn outline and the
 * measurements printed on the template can never disagree.
 */
export function layoutToPath(font: Font, layout: Layout, dp = 3): string {
  const parts: string[] = [];
  for (const line of layout.lines) {
    if (line.empty) continue;
    for (const word of line.words) {
      const d = font
        .getPath(word.text, layout.box.x + word.x, layout.box.y + line.baseline, layout.fontSize, {
          kerning: true,
          letterSpacing: line.letterSpacing,
        })
        .toPathData(dp);
      if (d) parts.push(d);
    }
  }
  return parts.join(' ');
}

/** Same geometry, drawn straight onto a canvas context already scaled to millimetres. */
export function drawLayout(
  ctx: CanvasRenderingContext2D,
  font: Font,
  layout: Layout,
  offsetX = 0,
  offsetY = 0,
): void {
  for (const line of layout.lines) {
    if (line.empty) continue;
    for (const word of line.words) {
      const path = font.getPath(
        word.text,
        offsetX + layout.box.x + word.x,
        offsetY + layout.box.y + line.baseline,
        layout.fontSize,
        { kerning: true, letterSpacing: line.letterSpacing },
      );
      path.draw(ctx);
    }
  }
}
