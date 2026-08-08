import { defaultCarveParams, defaultLight, defaultWood } from './lib/carveSurface';
import { defaultPrintSettings } from './lib/print';
import { defaultTemplateSettings } from './lib/template';
import { defaultTypography } from './lib/textLayout';
import {
  DOC_VERSION,
  defaultDimensions,
  defaultOutline,
  defaultSelection,
  defaultTextBox,
  type Appearance,
  type Doc,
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
    light: defaultLight(),
    appearance: defaultAppearance(),
    template: defaultTemplateSettings(),
    print: defaultPrintSettings(),
  };
}

/**
 * Fold a loaded or imported document onto the current defaults, so a project
 * saved by an older build still opens once new settings have been added.
 */
export function migrateDoc(input: Partial<Doc> | undefined): Doc {
  const base = newDoc();
  if (!input) return base;
  return {
    ...base,
    ...input,
    version: DOC_VERSION,
    outline: { ...base.outline, ...input.outline },
    selection: { ...base.selection, ...input.selection },
    dims: { ...base.dims, ...input.dims },
    typography: { ...base.typography, ...input.typography },
    textBox: { ...base.textBox, ...input.textBox },
    carve: { ...base.carve, ...input.carve },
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
