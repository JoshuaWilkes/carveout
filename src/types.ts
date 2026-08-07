import type { CarveParams, LightParams, WoodOptions } from './lib/carveSurface';
import type { BoardShape, Poly, Rect } from './lib/geometry';
import type { PrintSettings } from './lib/print';
import type { TemplateSettings } from './lib/template';
import type { TypographyOptions } from './lib/textLayout';
import type { TextBoxMode } from './lib/textArea';
import type { Unit } from './lib/units';

export interface ImageRef {
  dataUrl: string;
  width: number;
  height: number;
  name: string;
}

export interface SelectionSettings {
  tolerance: number;
  contiguous: boolean;
  /** Flip the selection — for when clicking the background is the easier shot. */
  invert: boolean;
  /** Pixels; positive grows the selection, negative shrinks it. */
  feather: number;
  fillHoles: boolean;
  largestOnly: boolean;
  simplifyPx: number;
  smoothPasses: number;
}

export const defaultSelection = (): SelectionSettings => ({
  tolerance: 22,
  contiguous: true,
  invert: false,
  feather: 0,
  fillHoles: true,
  largestOnly: true,
  simplifyPx: 1.6,
  smoothPasses: 2,
});

export interface OutlineState {
  /** 'photo' traces the uploaded image; 'shape' uses a generated board profile. */
  source: 'photo' | 'shape';
  shape: BoardShape;
  cornerRadiusMm: number;
  /** Traced outline in image pixel coordinates. Empty until a selection is made. */
  tracedPoly: Poly;
}

export const defaultOutline = (): OutlineState => ({
  source: 'shape',
  shape: 'rounded',
  cornerRadiusMm: 18,
  tracedPoly: [],
});

export interface Dimensions {
  widthMm: number;
  heightMm: number;
  /** Hold the traced aspect ratio when one dimension is edited. */
  lockAspect: boolean;
  thicknessMm: number;
}

export const defaultDimensions = (): Dimensions => ({
  widthMm: 300,
  heightMm: 150,
  lockAspect: true,
  thicknessMm: 20,
});

export interface TextBoxSettings {
  mode: TextBoxMode;
  /** Clear space held back from the outline, in mm. */
  marginMm: number;
  manual: Rect | null;
}

export const defaultTextBox = (): TextBoxSettings => ({
  mode: 'auto',
  marginMm: 15,
  manual: null,
});

export interface Appearance {
  /** Use the uploaded photo as the surface, rather than procedural timber. */
  usePhoto: boolean;
  woodColour: string;
  letterColour: string;
  letterOpacity: number;
  wood: WoodOptions;
  background: string;
}

export interface CustomFontRef {
  name: string;
  /** base64 of the original font file, so an exported project stays portable. */
  data: string;
}

export const DOC_VERSION = 1;

export interface Doc {
  version: number;
  name: string;
  unit: Unit;
  image: ImageRef | null;
  outline: OutlineState;
  selection: SelectionSettings;
  dims: Dimensions;
  fontId: string;
  customFont: CustomFontRef | null;
  typography: TypographyOptions;
  textBox: TextBoxSettings;
  carve: CarveParams;
  light: LightParams;
  appearance: Appearance;
  template: TemplateSettings;
  print: PrintSettings;
}

export interface ProjectMeta {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  thumbnail?: string;
}

export interface SavedProject extends ProjectMeta {
  doc: Doc;
}
