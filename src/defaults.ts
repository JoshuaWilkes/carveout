import { defaultCarveParams, defaultLight, defaultWood } from './lib/carveSurface';
import type { Rect } from './lib/geometry';
import { defaultPrintSettings } from './lib/print';
import { defaultTemplateSettings } from './lib/template';
import { rectToManual, uniformMargins } from './lib/textArea';
import { defaultTypography } from './lib/textLayout';
import {
  DOC_VERSION,
  defaultDimensions,
  defaultOutline,
  defaultSelection,
  defaultTextBox,
  type Appearance,
  type Dimensions,
  defaultCarving,
  type Doc,
  type TextBoxSettings,
} from './types';

export const defaultAppearance = (): Appearance => ({
  usePhoto: true,
  woodColour: '#b6884f',
  letterColour: '#3a2312',
  letterOpacity: 0,
  wood: defaultWood(),
  background: '#171412',
});

export function newDoc(): Doc {
  return {
    version: DOC_VERSION,
    name: 'Untitled carving',
    unit: 'mm',
    image: null,
    outline: defaultOutline(),
    selection: defaultSelection(),
    dims: defaultDimensions(),
    scaleRef: null,
    fontId: 'cinzel',
    customFont: null,
    typography: defaultTypography(),
    textBox: defaultTextBox(),
    carve: defaultCarveParams(),
    carving: defaultCarving(),
    light: defaultLight(),
    appearance: defaultAppearance(),
    template: defaultTemplateSettings(),
    print: defaultPrintSettings(),
  };
}

/**
 * Text box settings changed shape: one margin became four, and a hand-placed box moved
 * from millimetres to fractions of the workpiece. Both are converted rather than
 * dropped, so an older project opens with the layout it was saved with.
 */
interface LegacyTextBox {
  marginMm?: number;
  manual?: Rect | null;
}

function migrateTextBox(
  input: (Partial<TextBoxSettings> & LegacyTextBox) | undefined,
  dims: Dimensions,
): TextBoxSettings {
  const base = defaultTextBox();
  if (!input) return base;

  const margins =
    input.margins ??
    (typeof input.marginMm === 'number' ? uniformMargins(input.marginMm) : base.margins);

  // A legacy manual box was absolute millimetres against a board pinned at the origin.
  const legacyManual =
    input.manual && !isFraction(input.manual)
      ? rectToManual(input.manual, { x: 0, y: 0, w: dims.widthMm, h: dims.heightMm })
      : (input.manual ?? null);

  return {
    ...base,
    ...input,
    margins: { ...base.margins, ...margins },
    manual: legacyManual,
  };
}

/** Fractional boxes live in 0..1; anything larger came from the millimetre era. */
const isFraction = (r: Rect): boolean =>
  r.x >= -1 && r.y >= -1 && r.w <= 2 && r.h <= 2 && r.x <= 2 && r.y <= 2;

/**
 * Fold a loaded or imported document onto the current defaults, so a project
 * saved by an older build still opens once new settings have been added.
 */
export function migrateDoc(input: Partial<Doc> | undefined): Doc {
  const base = newDoc();
  if (!input) return base;
  const dims = { ...base.dims, ...input.dims };
  return {
    ...base,
    ...input,
    version: DOC_VERSION,
    outline: { ...base.outline, ...input.outline },
    selection: { ...base.selection, ...input.selection },
    dims,
    typography: { ...base.typography, ...input.typography },
    textBox: migrateTextBox(input.textBox, dims),
    carve: { ...base.carve, ...input.carve },
    carving: { ...base.carving, ...input.carving },
    light: { ...base.light, ...input.light },
    appearance: {
      ...base.appearance,
      ...input.appearance,
      wood: { ...base.appearance.wood, ...input.appearance?.wood },
    },
    template: { ...base.template, ...input.template },
    print: { ...base.print, ...input.print },
  };
}
