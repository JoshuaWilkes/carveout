import { polyToPathData, type Poly, type Rect } from './geometry';
import type { Layout } from './textLayout';
import { formatLength, gridSpacing, tickPlan, type Unit } from './units';

/**
 * The measured template — the thing you actually take to the bench.
 *
 * Everything is drawn in millimetre user units at 1:1, so printing it without
 * scaling gives a sheet whose every dimension matches the workpiece. The furniture
 * around the drawing (rulers off both datum edges, baseline offsets, cap-height
 * brackets, overall dimensions) is there so the design can be marked out with a
 * rule and a square directly from the numbers, without the printed sheet being
 * traced or transferred at all.
 */

export interface TemplateSettings {
  showRulers: boolean;
  showGrid: boolean;
  showDimensions: boolean;
  showBaselines: boolean;
  showTextBox: boolean;
  showCentreLines: boolean;
  showOutline: boolean;
  letterStyle: 'outline' | 'filled' | 'both';
  /** Imperial only: print vulgar fractions instead of decimals. */
  fractional: boolean;
  denom: number;
}

export const defaultTemplateSettings = (): TemplateSettings => ({
  showRulers: true,
  showGrid: false,
  showDimensions: true,
  showBaselines: true,
  showTextBox: true,
  showCentreLines: true,
  showOutline: true,
  letterStyle: 'outline',
  fractional: true,
  denom: 16,
});

export interface TemplateInput {
  /** Workpiece outline in mm, bounding box anchored at the origin. */
  boardPoly: Poly;
  widthMm: number;
  heightMm: number;
  layout: Layout | null;
  /** Glyph outlines as SVG path data, in board millimetres. */
  glyphPath: string;
  textBox: Rect;
  unit: Unit;
  settings: TemplateSettings;
  title: string;
  fontName: string;
}

export interface BuiltTemplate {
  /** Drawing content, in millimetre units, ready to drop inside an <svg>. */
  inner: string;
  /** Full standalone document. */
  svg: string;
  totalWidth: number;
  totalHeight: number;
  /** Offset of the workpiece origin within the sheet. */
  originX: number;
  originY: number;
}

const GUTTER_LEFT = 17;
const GUTTER_TOP = 17;
const GUTTER_RIGHT = 13;
const GUTTER_BOTTOM = 13;
const TITLE_HEIGHT = 26;

const n = (v: number): string => {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
};

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

interface TextOpts {
  size?: number;
  anchor?: 'start' | 'middle' | 'end';
  fill?: string;
  baseline?: string;
  weight?: number;
  rotate?: number;
}

function label(x: number, y: number, text: string, o: TextOpts = {}): string {
  const {
    size = 2.6,
    anchor = 'start',
    fill = '#111',
    baseline = 'auto',
    weight = 400,
    rotate,
  } = o;
  const transform = rotate ? ` transform="rotate(${n(rotate)} ${n(x)} ${n(y)})"` : '';
  return (
    `<text x="${n(x)}" y="${n(y)}" font-size="${n(size)}" text-anchor="${anchor}" ` +
    `fill="${fill}" font-weight="${weight}" dominant-baseline="${baseline}"` +
    `${transform}>${esc(text)}</text>`
  );
}

const line = (x1: number, y1: number, x2: number, y2: number, cls: string): string =>
  `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" class="${cls}"/>`;

/** Ruler running off a datum edge, graduated for the unit in play. */
function ruler(
  axis: 'x' | 'y',
  lengthMm: number,
  originX: number,
  originY: number,
  unit: Unit,
): string {
  const plan = tickPlan(unit);
  const parts: string[] = [];
  const MAJOR = 6.5;
  const MID = 4.2;
  const MINOR = 2.4;

  // Guard against a pathological board size producing tens of thousands of ticks.
  const count = Math.floor(lengthMm / plan.minor);
  const step = count > 4000 ? plan.mid : plan.minor;

  for (let v = 0; v <= lengthMm + 1e-6; v += step) {
    const isMajor = Math.abs(v / plan.major - Math.round(v / plan.major)) < 1e-6;
    const isMid = Math.abs(v / plan.mid - Math.round(v / plan.mid)) < 1e-6;
    const len = isMajor ? MAJOR : isMid ? MID : MINOR;

    if (axis === 'x') {
      const x = originX + v;
      parts.push(line(x, originY, x, originY - len, isMajor ? 'tick-major' : 'tick'));
      if (isMajor) {
        parts.push(
          label(x, originY - len - 1.2, plan.label(v), { size: 3, anchor: 'middle', fill: '#333' }),
        );
      }
    } else {
      const y = originY + v;
      parts.push(line(originX, y, originX - len, y, isMajor ? 'tick-major' : 'tick'));
      if (isMajor) {
        parts.push(
          label(originX - len - 1.2, y, plan.label(v), {
            size: 3,
            anchor: 'middle',
            fill: '#333',
            baseline: 'middle',
            rotate: -90,
          }),
        );
      }
    }
  }

  // Datum edge itself.
  if (axis === 'x') parts.push(line(originX, originY, originX + lengthMm, originY, 'ruler-edge'));
  else parts.push(line(originX, originY, originX, originY + lengthMm, 'ruler-edge'));

  return parts.join('');
}

/** Dimension line with arrowheads and the measurement centred on it. */
function dimension(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  text: string,
  vertical: boolean,
): string {
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const parts = [
    `<line x1="${n(x1)}" y1="${n(y1)}" x2="${n(x2)}" y2="${n(y2)}" class="dim" ` +
      `marker-start="url(#arrow-start)" marker-end="url(#arrow-end)"/>`,
  ];
  const pad = 1.6;
  if (vertical) {
    parts.push(
      `<rect x="${n(mx - 5.5)}" y="${n(my - 8)}" width="11" height="16" class="dim-bg"/>`,
      label(mx, my, text, {
        size: 3.2,
        anchor: 'middle',
        baseline: 'middle',
        weight: 600,
        rotate: -90,
      }),
    );
  } else {
    parts.push(
      `<rect x="${n(mx - 12)}" y="${n(my - 2.4 - pad)}" width="24" height="${n(4.8 + pad * 2)}" class="dim-bg"/>`,
      label(mx, my, text, { size: 3.2, anchor: 'middle', baseline: 'middle', weight: 600 }),
    );
  }
  return parts.join('');
}

function crosshair(x: number, y: number, r = 3): string {
  return (
    line(x - r, y, x + r, y, 'reg') +
    line(x, y - r, x, y + r, 'reg') +
    `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r * 0.55)}" class="reg-c"/>`
  );
}

export function buildTemplate(input: TemplateInput): BuiltTemplate {
  const { boardPoly, widthMm, heightMm, layout, glyphPath, textBox, unit, settings } = input;
  const fmt = (mm: number) =>
    formatLength(mm, unit, { fractional: settings.fractional, denom: settings.denom });

  const originX = GUTTER_LEFT;
  const originY = GUTTER_TOP;
  const totalWidth = widthMm + GUTTER_LEFT + GUTTER_RIGHT;
  const totalHeight = heightMm + GUTTER_TOP + GUTTER_BOTTOM + TITLE_HEIGHT;

  const board = boardPoly.length ? boardPoly : [];
  const parts: string[] = [];

  /* --- workpiece ------------------------------------------------------- */
  parts.push(`<g transform="translate(${n(originX)} ${n(originY)})">`);

  if (settings.showGrid) {
    const g = gridSpacing(unit);
    const grid: string[] = [];
    for (let x = 0; x <= widthMm + 1e-6; x += g.minor) {
      const major = Math.abs(x / g.major - Math.round(x / g.major)) < 1e-6;
      grid.push(line(x, 0, x, heightMm, major ? 'grid-major' : 'grid'));
    }
    for (let y = 0; y <= heightMm + 1e-6; y += g.minor) {
      const major = Math.abs(y / g.major - Math.round(y / g.major)) < 1e-6;
      grid.push(line(0, y, widthMm, y, major ? 'grid-major' : 'grid'));
    }
    parts.push(`<g clip-path="url(#board-clip)">${grid.join('')}</g>`);
  }

  if (settings.showOutline && board.length > 2) {
    parts.push(`<path d="${polyToPathData(board)}" class="outline"/>`);
  }

  if (settings.showCentreLines) {
    parts.push(
      line(widthMm / 2, -4, widthMm / 2, heightMm + 4, 'centre'),
      line(-4, heightMm / 2, widthMm + 4, heightMm / 2, 'centre'),
    );
  }

  if (settings.showTextBox) {
    parts.push(
      `<rect x="${n(textBox.x)}" y="${n(textBox.y)}" width="${n(textBox.w)}" ` +
        `height="${n(textBox.h)}" class="textbox"/>`,
    );
  }

  /* --- baselines and cap heights ---------------------------------------- */
  if (settings.showBaselines && layout) {
    for (const l of layout.lines) {
      if (l.empty) continue;
      const y = textBox.y + l.baseline;
      const capY = textBox.y + l.capTop;
      parts.push(
        line(textBox.x - 6, y, textBox.x + textBox.w + 2, y, 'baseline'),
        line(textBox.x - 3, capY, textBox.x + textBox.w + 2, capY, 'capline'),
      );
      // Offsets from the top and left datum edges, which is how it gets marked out.
      parts.push(
        label(textBox.x + textBox.w + 3, y - 0.6, fmt(y), { size: 2.5, fill: '#8a3b12' }),
        label(textBox.x + textBox.w + 3, capY - 0.6, fmt(capY), { size: 2.2, fill: '#a08040' }),
      );
      parts.push(line(l.inkLeft + textBox.x, y + 1, l.inkLeft + textBox.x, y + 5, 'lead'));
      parts.push(
        label(textBox.x + l.inkLeft, y + 7.4, fmt(textBox.x + l.inkLeft), {
          size: 2.3,
          anchor: 'middle',
          fill: '#8a3b12',
        }),
      );
    }
  }

  /* --- lettering --------------------------------------------------------- */
  if (glyphPath) {
    const cls =
      settings.letterStyle === 'filled'
        ? 'glyph-fill'
        : settings.letterStyle === 'both'
          ? 'glyph-both'
          : 'glyph-outline';
    parts.push(`<path d="${glyphPath}" class="${cls}" fill-rule="nonzero"/>`);
  }

  // Registration marks on the workpiece bounding box.
  parts.push(crosshair(0, 0), crosshair(widthMm, 0), crosshair(0, heightMm), crosshair(widthMm, heightMm));
  parts.push('</g>');

  /* --- rulers ------------------------------------------------------------ */
  if (settings.showRulers) {
    parts.push(`<g class="rulers">`);
    parts.push(ruler('x', widthMm, originX, originY - 1.5, unit));
    parts.push(ruler('y', heightMm, originX - 1.5, originY, unit));
    parts.push(
      label(originX - 9.5, originY - 8, '0', { size: 3, anchor: 'middle', weight: 700 }),
      label(originX + widthMm / 2, originY - 12.6, `${unit === 'in' ? 'inches' : unit}  →`, {
        size: 2.6,
        anchor: 'middle',
        fill: '#666',
      }),
    );
    parts.push('</g>');
  }

  /* --- overall dimensions ------------------------------------------------ */
  if (settings.showDimensions) {
    const dy = originY + heightMm + 7;
    const dx = originX + widthMm + 7;
    parts.push(dimension(originX, dy, originX + widthMm, dy, fmt(widthMm), false));
    parts.push(dimension(dx, originY, dx, originY + heightMm, fmt(heightMm), true));
    parts.push(
      line(originX, originY + heightMm, originX, dy + 2, 'ext'),
      line(originX + widthMm, originY + heightMm, originX + widthMm, dy + 2, 'ext'),
      line(originX + widthMm, originY, dx + 2, originY, 'ext'),
      line(originX + widthMm, originY + heightMm, dx + 2, originY + heightMm, 'ext'),
    );
  }

  /* --- title block ------------------------------------------------------- */
  const ty = originY + heightMm + GUTTER_BOTTOM;
  parts.push(`<g transform="translate(${n(originX)} ${n(ty)})">`);
  parts.push(
    `<line x1="0" y1="0" x2="${n(widthMm)}" y2="0" class="rule"/>`,
    label(0, 5.4, input.title || 'Carving template', { size: 4, weight: 700 }),
  );

  const facts: string[] = [
    `${fmt(widthMm)} × ${fmt(heightMm)}`,
    input.fontName,
  ];
  if (layout) {
    facts.push(`cap height ${fmt(layout.capHeightMm)}`);
    facts.push(`line spacing ${fmt(layout.lineStepMm)}`);
    facts.push(`${layout.lines.filter((l) => !l.empty).length} line(s)`);
  }
  parts.push(label(0, 10.6, facts.join('   ·   '), { size: 2.7, fill: '#444' }));
  parts.push(
    label(0, 15.2, 'Print at 100% / actual size. Check the square below measures true before marking out.', {
      size: 2.5,
      fill: '#666',
    }),
  );

  // Calibration square: the cheapest possible guard against a printer silently
  // scaling the sheet and every measurement on it being quietly wrong.
  const calSide = unit === 'in' ? 50.8 : 50;
  const calLabel = unit === 'in' ? '2 in' : '50 mm';
  const calX = Math.max(0, widthMm - calSide);
  parts.push(
    `<rect x="${n(calX)}" y="2.5" width="${n(calSide)}" height="${n(Math.min(calSide, 18))}" class="calib"/>`,
    label(calX + calSide / 2, 2.5 + Math.min(calSide, 18) / 2, `${calLabel} wide`, {
      size: 2.8,
      anchor: 'middle',
      baseline: 'middle',
      fill: '#8a3b12',
      weight: 600,
    }),
  );
  parts.push('</g>');

  const defs =
    `<defs>` +
    `<clipPath id="board-clip"><path d="${polyToPathData(board.length ? board : [{ x: 0, y: 0 }, { x: widthMm, y: 0 }, { x: widthMm, y: heightMm }, { x: 0, y: heightMm }])}"/></clipPath>` +
    `<marker id="arrow-end" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#111"/></marker>` +
    `<marker id="arrow-start" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M 0 0 L 10 5 L 0 10 z" fill="#111"/></marker>` +
    `</defs>`;

  const style = `<style>
    text { font-family: -apple-system, "Segoe UI", Roboto, "Helvetica Neue", sans-serif; }
    .outline { fill: none; stroke: #111; stroke-width: 0.5; stroke-linejoin: round; }
    .grid { stroke: #d9d9d9; stroke-width: 0.08; }
    .grid-major { stroke: #bcbcbc; stroke-width: 0.16; }
    .textbox { fill: none; stroke: #3d7ab8; stroke-width: 0.22; stroke-dasharray: 2.2 1.6; }
    .centre { stroke: #7a7a7a; stroke-width: 0.18; stroke-dasharray: 6 1.6 1 1.6; }
    .baseline { stroke: #c2410c; stroke-width: 0.28; }
    .capline { stroke: #c9a227; stroke-width: 0.18; stroke-dasharray: 1.6 1.4; }
    .lead { stroke: #c2410c; stroke-width: 0.18; }
    .glyph-outline { fill: none; stroke: #111; stroke-width: 0.3; }
    .glyph-fill { fill: #111; stroke: none; }
    .glyph-both { fill: #d8d8d8; stroke: #111; stroke-width: 0.28; }
    .tick { stroke: #555; stroke-width: 0.14; }
    .tick-major { stroke: #111; stroke-width: 0.26; }
    .ruler-edge { stroke: #111; stroke-width: 0.3; }
    .dim { stroke: #111; stroke-width: 0.22; }
    .dim-bg { fill: #fff; }
    .ext { stroke: #999; stroke-width: 0.14; }
    .reg { stroke: #c2410c; stroke-width: 0.22; }
    .reg-c { fill: none; stroke: #c2410c; stroke-width: 0.18; }
    .rule { stroke: #111; stroke-width: 0.4; }
    .calib { fill: none; stroke: #8a3b12; stroke-width: 0.35; stroke-dasharray: 1.4 1.2; }
  </style>`;

  const inner = defs + style + parts.join('');
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${n(totalWidth)}mm" height="${n(totalHeight)}mm" ` +
    `viewBox="0 0 ${n(totalWidth)} ${n(totalHeight)}">` +
    `<rect width="${n(totalWidth)}" height="${n(totalHeight)}" fill="#fff"/>` +
    `${inner}</svg>`;

  return { inner, svg, totalWidth, totalHeight, originX, originY };
}

/* ---------------------------------------------------------------------------
 * Marking-out schedule. The same numbers the drawing carries, in a form that can
 * be read off at the bench or pasted into a cut list.
 * ------------------------------------------------------------------------- */

export interface ScheduleRow {
  line: string;
  baselineFromTop: number;
  capTopFromTop: number;
  leftFromLeft: number;
  rightFromLeft: number;
  width: number;
  height: number;
}

export function markingSchedule(layout: Layout | null, textBox: Rect): ScheduleRow[] {
  if (!layout) return [];
  return layout.lines
    .filter((l) => !l.empty)
    .map((l) => ({
      line: l.text,
      baselineFromTop: textBox.y + l.baseline,
      capTopFromTop: textBox.y + l.capTop,
      leftFromLeft: textBox.x + l.inkLeft,
      rightFromLeft: textBox.x + l.inkRight,
      width: l.inkWidth,
      height: l.inkBottom - l.inkTop,
    }));
}

export function scheduleToCsv(rows: ScheduleRow[], unit: Unit): string {
  const conv = (mm: number) => formatLength(mm, unit, { withUnit: false, fractional: false });
  const head = [
    'line',
    `left_from_left_edge_${unit}`,
    `right_from_left_edge_${unit}`,
    `width_${unit}`,
    `cap_top_from_top_edge_${unit}`,
    `baseline_from_top_edge_${unit}`,
    `ink_height_${unit}`,
  ];
  const body = rows.map((r) =>
    [
      `"${r.line.replace(/"/g, '""')}"`,
      conv(r.leftFromLeft),
      conv(r.rightFromLeft),
      conv(r.width),
      conv(r.capTopFromTop),
      conv(r.baselineFromTop),
      conv(r.height),
    ].join(','),
  );
  return [head.join(','), ...body].join('\n');
}
