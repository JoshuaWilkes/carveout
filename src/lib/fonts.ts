import { parse, type Font } from 'opentype.js';
import { commandBounds, type PathCommandLike } from './pathBounds';

/**
 * Lettering styles.
 *
 * Fonts are bundled as static TrueType files and parsed with opentype.js rather
 * than handed to the browser as web fonts, because the app needs real glyph
 * outlines and real advance widths: outlines to export a traceable vector
 * template, advance widths to do the line-breaking arithmetic itself. They load
 * on demand — nothing is fetched until a style is actually shown or chosen.
 *
 * All bundled families are open-source (SIL OFL 1.1, except Roboto Slab which is
 * Apache-2.0). Attribution and full licence text: public/fonts/LICENCES.txt.
 */

export interface FontSpec {
  id: string;
  /** Name shown in the picker. */
  name: string;
  /** Short note on where the style earns its keep on a workpiece. */
  note: string;
  group: 'Serif' | 'Sans' | 'Script' | 'Display';
  file?: string;
  /** Set for a font the user supplied themselves. */
  custom?: boolean;
}

export const BUILTIN_FONTS: FontSpec[] = [
  {
    id: 'cinzel',
    name: 'Cinzel',
    note: 'Roman capitals — the classic chisel-carved letterform',
    group: 'Serif',
    file: 'cinzel.ttf',
  },
  {
    id: 'ebgaramond',
    name: 'EB Garamond',
    note: 'Old-style serif, generous counters',
    group: 'Serif',
    file: 'ebgaramond.ttf',
  },
  {
    id: 'cormorant',
    name: 'Cormorant Garamond',
    note: 'Fine, elegant serif — best at larger sizes',
    group: 'Serif',
    file: 'cormorant.ttf',
  },
  {
    id: 'playfair',
    name: 'Playfair Display',
    note: 'High stroke contrast, strong verticals',
    group: 'Serif',
    file: 'playfair.ttf',
  },
  {
    id: 'merriweather',
    name: 'Merriweather',
    note: 'Sturdy serif, wide and forgiving to carve',
    group: 'Serif',
    file: 'merriweather.ttf',
  },
  {
    id: 'robotoslab',
    name: 'Roboto Slab',
    note: 'Even slab serif — very forgiving for a first sign',
    group: 'Serif',
    file: 'robotoslab.ttf',
  },
  {
    id: 'montserrat',
    name: 'Montserrat',
    note: 'Geometric sans, near-uniform stroke width',
    group: 'Sans',
    file: 'montserrat.ttf',
  },
  {
    id: 'oswald',
    name: 'Oswald',
    note: 'Condensed sans — fits more on a narrow board',
    group: 'Sans',
    file: 'oswald.ttf',
  },
  {
    id: 'bebasneue',
    name: 'Bebas Neue',
    note: 'Tall condensed capitals, no lowercase',
    group: 'Sans',
    file: 'bebasneue.ttf',
  },
  {
    id: 'stardos',
    name: 'Stardos Stencil',
    note: 'Stencil breaks — no islands to fall out',
    group: 'Display',
    file: 'stardos.ttf',
  },
  {
    id: 'dancingscript',
    name: 'Dancing Script',
    note: 'Casual joined script',
    group: 'Script',
    file: 'dancingscript.ttf',
  },
  {
    id: 'greatvibes',
    name: 'Great Vibes',
    note: 'Formal copperplate script — fine hairlines',
    group: 'Script',
    file: 'greatvibes.ttf',
  },
  {
    id: 'unifraktur',
    name: 'Unifraktur Maguntia',
    note: 'Blackletter — heavy stems, ornate',
    group: 'Display',
    file: 'unifraktur.ttf',
  },
];

export const CUSTOM_FONT_ID = 'custom';

const cache = new Map<string, Font>();
const pending = new Map<string, Promise<Font>>();

/** Custom fonts live only for the session unless the project that holds them is saved. */
let customFont: { spec: FontSpec; data: ArrayBuffer } | null = null;

export function fontList(): FontSpec[] {
  return customFont ? [customFont.spec, ...BUILTIN_FONTS] : BUILTIN_FONTS;
}

export function findSpec(id: string): FontSpec | undefined {
  return fontList().find((f) => f.id === id);
}

function parseBuffer(buffer: ArrayBuffer): Font {
  const font = parse(buffer);
  if (!font.unitsPerEm) throw new Error('Font is missing unitsPerEm');
  return font;
}

/**
 * Install a user-supplied .ttf/.otf/.woff. Kept in memory as the raw bytes so it
 * can be embedded when the project is exported and still work on another machine.
 */
export function installCustomFont(name: string, data: ArrayBuffer): FontSpec {
  const font = parseBuffer(data);
  const spec: FontSpec = {
    id: CUSTOM_FONT_ID,
    name: name.replace(/\.(ttf|otf|woff)$/i, ''),
    note: 'Your own font file',
    group: 'Display',
    custom: true,
  };
  customFont = { spec, data };
  cache.set(CUSTOM_FONT_ID, font);
  return spec;
}

export function customFontData(): { name: string; data: ArrayBuffer } | null {
  return customFont ? { name: customFont.spec.name, data: customFont.data } : null;
}

export function clearCustomFont(): void {
  customFont = null;
  cache.delete(CUSTOM_FONT_ID);
}

export function getLoadedFont(id: string): Font | undefined {
  return cache.get(id);
}

export async function loadFont(id: string): Promise<Font> {
  const hit = cache.get(id);
  if (hit) return hit;

  const inFlight = pending.get(id);
  if (inFlight) return inFlight;

  const spec = BUILTIN_FONTS.find((f) => f.id === id);
  if (!spec?.file) throw new Error(`Unknown font: ${id}`);

  const url = `${import.meta.env.BASE_URL}fonts/${spec.file}`;
  const task = fetch(url)
    .then((res) => {
      if (!res.ok) throw new Error(`Could not load ${spec.name} (${res.status})`);
      return res.arrayBuffer();
    })
    .then((buf) => {
      const font = parseBuffer(buf);
      cache.set(id, font);
      pending.delete(id);
      return font;
    })
    .catch((err) => {
      pending.delete(id);
      throw err;
    });

  pending.set(id, task);
  return task;
}

export interface FontMetrics {
  unitsPerEm: number;
  /** Height of a flat-topped capital, in font units. */
  capHeight: number;
  xHeight: number;
  ascender: number;
  descender: number;
}

export function metricsOf(font: Font): FontMetrics {
  const upm = font.unitsPerEm;
  const os2 = (font.tables as Record<string, any>).os2 ?? {};

  const inkTop = (ch: string): number | null => {
    const glyph = font.charToGlyph(ch);
    const box = glyph ? commandBounds(glyph.path.commands as PathCommandLike[]) : null;
    return box && box.y2 > 0 ? box.y2 : null;
  };

  // sCapHeight is optional and occasionally nonsense, so fall back to measuring an H.
  let capHeight: number = os2.sCapHeight;
  if (!capHeight || capHeight <= 0 || capHeight > upm * 1.5) {
    capHeight = inkTop('H') ?? upm * 0.7;
  }

  let xHeight: number = os2.sxHeight;
  if (!xHeight || xHeight <= 0 || xHeight > upm * 1.5) {
    xHeight = inkTop('x') ?? capHeight * 0.72;
  }

  return {
    unitsPerEm: upm,
    capHeight,
    xHeight,
    ascender: font.ascender,
    descender: font.descender,
  };
}
