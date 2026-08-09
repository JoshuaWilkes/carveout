import type { CarveParams, LightParams, WoodOptions } from './lib/carveSurface';
import type { BoardShape, Poly, Pt, Rect } from './lib/geometry';
import type { PrintSettings } from './lib/print';
import type { TemplateSettings } from './lib/template';
import type { TypographyOptions } from './lib/textLayout';
import {
  uniformMargins,
  type Margins,
  type TextBoxFit,
  type TextBoxMode,
} from './lib/textArea';
import type { CarveMethod } from './lib/carving/technique';
import { DEFAULT_TIMBER } from './lib/carving/timber';
import type { Unit } from './lib/units';

export interface ImageRef {
  dataUrl: string;
  width: number;
  height: number;
  name: string;
}

/** How the user is picking the workpiece out of the photo. */
export type SelectionTool = 'wand' | 'rect' | 'lasso';

/** What a hand-drawn region is for once it has been drawn. */
export type RegionMode = 'outline' | 'refine';

export interface SelectionSettings {
  tool: SelectionTool;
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
  /**
   * Region drawn by hand, in image pixel coordinates. A rectangle is stored as its
   * four corners, a lasso as its traced ring — one shape covers both tools.
   */
  region: Poly | null;
  /** 'outline' takes the drawn shape as-is; 'refine' snaps to the real edge inside it. */
  regionMode: RegionMode;
}

export const defaultSelection = (): SelectionSettings => ({
  tool: 'wand',
  tolerance: 22,
  contiguous: true,
  invert: false,
  feather: 0,
  fillHoles: true,
  largestOnly: true,
  simplifyPx: 1.6,
  smoothPasses: 2,
  region: null,
  regionMode: 'refine',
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

/**
 * A known length marked on the photo, used to give the trace a real-world size.
 *
 * Both ends are in image pixel coordinates, so the reference survives the photo being
 * displayed at any size and stays valid as long as the photo does. One line is enough:
 * a photo shot square-on has a single scale, and deriving both axes from it means the
 * traced outline keeps exactly the proportions it was traced with.
 */
export interface ScaleRef {
  a: Pt;
  b: Pt;
  /** What the line between a and b actually measures, in millimetres. */
  lengthMm: number;
}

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
  /** Clear space held back from the outline on each side, in mm. */
  margins: Margins;
  /** All four sides move together, so the common case stays a single number. */
  linkedMargins: boolean;
  /** How the automatic search chooses between the rectangles that fit. */
  fit: TextBoxFit;
  /** Hand-placed box, as fractions of the workpiece bounding box. */
  manual: Rect | null;
  /** Hold a hand-placed box inside the outline and its margins. */
  constrainToPiece: boolean;
}

export const defaultTextBox = (): TextBoxSettings => ({
  mode: 'auto',
  margins: uniformMargins(15),
  linkedMargins: true,
  fit: 'widest',
  manual: null,
  constrainToPiece: true,
});

/**
 * What the piece is made of and which way its fibres run.
 *
 * Kept apart from `appearance.wood`, which only decides what the procedural timber
 * looks like when there is no photo. This is about the real board: the species drives
 * the carving advice, and the grain direction decides which way half the cuts are
 * made. Neither can be recovered from a photograph, so both are asked for.
 */
export interface CarvingSettings {
  timberId: string;
  /** Direction the grain runs, degrees clockwise from the workpiece's width. */
  grainDeg: number;
  /** How the trench is made, which changes what the centre line means. */
  method: CarveMethod;
}

export const defaultCarving = (): CarvingSettings => ({
  timberId: DEFAULT_TIMBER,
  grainDeg: 0,
  method: 'walls',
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
  /** When set, `dims` is derived from this rather than typed. */
  scaleRef: ScaleRef | null;
  fontId: string;
  customFont: CustomFontRef | null;
  typography: TypographyOptions;
  textBox: TextBoxSettings;
  carve: CarveParams;
  carving: CarvingSettings;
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
