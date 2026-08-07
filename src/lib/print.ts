import type { BuiltTemplate } from './template';

/**
 * Printing at 1:1.
 *
 * A workshop template is only useful if what comes out of the printer measures the
 * same as what is on screen, so the sheet is split across as many pages as the true
 * size needs rather than being shrunk to fit. Tiles carry an overlap band and
 * alignment crosshairs so they can be butted together and taped, and every sheet
 * says where it belongs in the grid.
 */

export type PageSizeId = 'A4' | 'A3' | 'Letter' | 'Legal';

export const PAGE_SIZES: Record<PageSizeId, { w: number; h: number; label: string }> = {
  A4: { w: 210, h: 297, label: 'A4 (210 × 297 mm)' },
  A3: { w: 297, h: 420, label: 'A3 (297 × 420 mm)' },
  Letter: { w: 215.9, h: 279.4, label: 'US Letter (8.5 × 11 in)' },
  Legal: { w: 215.9, h: 355.6, label: 'US Legal (8.5 × 14 in)' },
};

export interface PrintSettings {
  page: PageSizeId;
  landscape: boolean;
  /** Printer margin held back on every edge, in mm. */
  marginMm: number;
  /** Shared band between neighbouring tiles, in mm. */
  overlapMm: number;
  /** 'actual' keeps 1:1 across as many sheets as needed; 'fit' squeezes onto one. */
  scaleMode: 'actual' | 'fit';
}

export const defaultPrintSettings = (): PrintSettings => ({
  page: 'A4',
  landscape: false,
  marginMm: 8,
  overlapMm: 12,
  scaleMode: 'actual',
});

export interface TilePlan {
  cols: number;
  rows: number;
  pageW: number;
  pageH: number;
  printableW: number;
  printableH: number;
  stepX: number;
  stepY: number;
  scale: number;
  /** True when the sheet is being scaled down rather than printed at true size. */
  scaled: boolean;
}

export function planTiles(
  contentW: number,
  contentH: number,
  settings: PrintSettings,
): TilePlan {
  const base = PAGE_SIZES[settings.page];
  const pageW = settings.landscape ? base.h : base.w;
  const pageH = settings.landscape ? base.w : base.h;
  const printableW = Math.max(20, pageW - settings.marginMm * 2);
  const printableH = Math.max(20, pageH - settings.marginMm * 2);

  if (settings.scaleMode === 'fit') {
    const scale = Math.min(printableW / contentW, printableH / contentH, 1);
    return {
      cols: 1,
      rows: 1,
      pageW,
      pageH,
      printableW,
      printableH,
      stepX: contentW,
      stepY: contentH,
      scale,
      scaled: scale < 0.999,
    };
  }

  // Overlap is shared between neighbours, so each extra tile only buys
  // (printable - overlap) of new ground.
  const stepX = Math.max(5, printableW - settings.overlapMm);
  const stepY = Math.max(5, printableH - settings.overlapMm);
  const cols = contentW <= printableW ? 1 : Math.ceil((contentW - settings.overlapMm) / stepX);
  const rows = contentH <= printableH ? 1 : Math.ceil((contentH - settings.overlapMm) / stepY);

  return {
    cols: Math.max(1, cols),
    rows: Math.max(1, rows),
    pageW,
    pageH,
    printableW,
    printableH,
    stepX,
    stepY,
    scale: 1,
    scaled: false,
  };
}

const n = (v: number): string => String(Math.round(v * 1000) / 1000);

/**
 * Tiles are separate <svg> elements in one document, so the template's internal
 * ids have to be made unique per sheet or every tile's clip path and arrowheads
 * resolve to the first sheet's copies.
 */
const TEMPLATE_IDS = ['board-clip', 'arrow-end', 'arrow-start'];

function namespaceIds(inner: string, suffix: string): string {
  let out = inner;
  for (const id of TEMPLATE_IDS) {
    out = out.split(`id="${id}"`).join(`id="${id}-${suffix}"`);
    out = out.split(`url(#${id})`).join(`url(#${id}-${suffix})`);
  }
  return out;
}

/** One printable page, as a standalone <svg> sized in millimetres. */
export function buildTileSvg(
  built: BuiltTemplate,
  plan: TilePlan,
  settings: PrintSettings,
  col: number,
  row: number,
): string {
  const m = settings.marginMm;
  const offsetX = plan.scaled ? 0 : col * plan.stepX;
  const offsetY = plan.scaled ? 0 : row * plan.stepY;
  const isLastCol = col === plan.cols - 1;
  const isLastRow = row === plan.rows - 1;
  const multi = plan.cols * plan.rows > 1;

  const furniture: string[] = [];

  // Printable area boundary — also the line to trim to when assembling.
  furniture.push(
    `<rect x="${n(m)}" y="${n(m)}" width="${n(plan.printableW)}" height="${n(plan.printableH)}" ` +
      `fill="none" stroke="#bbb" stroke-width="0.2" stroke-dasharray="3 2"/>`,
  );

  if (multi && !plan.scaled) {
    const band = settings.overlapMm;
    // Shade the strips shared with the next tile across and down.
    if (!isLastCol) {
      furniture.push(
        `<rect x="${n(m + plan.printableW - band)}" y="${n(m)}" width="${n(band)}" ` +
          `height="${n(plan.printableH)}" fill="#f0a" fill-opacity="0.06"/>`,
        `<line x1="${n(m + plan.printableW - band)}" y1="${n(m)}" ` +
          `x2="${n(m + plan.printableW - band)}" y2="${n(m + plan.printableH)}" ` +
          `stroke="#c2410c" stroke-width="0.3"/>`,
      );
    }
    if (!isLastRow) {
      furniture.push(
        `<rect x="${n(m)}" y="${n(m + plan.printableH - band)}" width="${n(plan.printableW)}" ` +
          `height="${n(band)}" fill="#f0a" fill-opacity="0.06"/>`,
        `<line x1="${n(m)}" y1="${n(m + plan.printableH - band)}" ` +
          `x2="${n(m + plan.printableW)}" y2="${n(m + plan.printableH - band)}" ` +
          `stroke="#c2410c" stroke-width="0.3"/>`,
      );
    }

    // Alignment crosshairs at the printable corners, so tiles register on a point
    // rather than on a guessed edge.
    const cross = (x: number, y: number) =>
      `<g stroke="#c2410c" stroke-width="0.25">` +
      `<line x1="${n(x - 3)}" y1="${n(y)}" x2="${n(x + 3)}" y2="${n(y)}"/>` +
      `<line x1="${n(x)}" y1="${n(y - 3)}" x2="${n(x)}" y2="${n(y + 3)}"/>` +
      `<circle cx="${n(x)}" cy="${n(y)}" r="1.4" fill="none"/></g>`;
    furniture.push(
      cross(m, m),
      cross(m + plan.printableW, m),
      cross(m, m + plan.printableH),
      cross(m + plan.printableW, m + plan.printableH),
    );

    furniture.push(
      `<text x="${n(m + 1.5)}" y="${n(m + plan.printableH - 1.5)}" font-size="3.4" ` +
        `font-family="sans-serif" fill="#c2410c" font-weight="700">` +
        `Sheet ${row + 1}-${col + 1} of ${plan.rows}×${plan.cols}` +
        `</text>`,
    );
  }

  if (plan.scaled) {
    furniture.push(
      `<text x="${n(m + 1.5)}" y="${n(m + 4.5)}" font-size="4" font-family="sans-serif" ` +
        `fill="#b91c1c" font-weight="700">NOT TO SCALE — printed at ${Math.round(plan.scale * 100)}%. ` +
        `Do not measure from this sheet.</text>`,
    );
  }

  const tx = m - offsetX * plan.scale;
  const ty = m - offsetY * plan.scale;
  const transform = plan.scaled
    ? `translate(${n(m)} ${n(m)}) scale(${n(plan.scale)})`
    : `translate(${n(tx)} ${n(ty)})`;

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" class="tile" width="${n(plan.pageW)}mm" ` +
    `height="${n(plan.pageH)}mm" viewBox="0 0 ${n(plan.pageW)} ${n(plan.pageH)}">` +
    `<rect width="${n(plan.pageW)}" height="${n(plan.pageH)}" fill="#fff"/>` +
    `<g transform="${transform}">` +
    `<clipPath id="tile-clip-${row}-${col}">` +
    `<rect x="${n(offsetX)}" y="${n(offsetY)}" width="${n(plan.printableW / plan.scale)}" ` +
    `height="${n(plan.printableH / plan.scale)}"/></clipPath>` +
    `<g clip-path="url(#tile-clip-${row}-${col})">${namespaceIds(built.inner, `${row}-${col}`)}</g>` +
    `</g>${furniture.join('')}</svg>`
  );
}

export function buildAllTiles(
  built: BuiltTemplate,
  settings: PrintSettings,
): { plan: TilePlan; tiles: string[] } {
  const plan = planTiles(built.totalWidth, built.totalHeight, settings);
  const tiles: string[] = [];
  for (let r = 0; r < plan.rows; r++) {
    for (let c = 0; c < plan.cols; c++) tiles.push(buildTileSvg(built, plan, settings, c, r));
  }
  return { plan, tiles };
}

/** `@page` rule matching the chosen sheet, so the browser doesn't re-margin it. */
export function pageStyle(plan: TilePlan): string {
  return `@page { size: ${n(plan.pageW)}mm ${n(plan.pageH)}mm; margin: 0; }`;
}
