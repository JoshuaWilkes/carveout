import type { Font } from 'opentype.js';
import { depthAt, type CarveParams } from '../carveSurface';
import type { Pt, Rect } from '../geometry';
import {
  analyseGlyph,
  GLYPH_PATH_UNITS,
  type Counter,
  type GlyphShape,
  type Junction,
  type RawStroke,
  type StrokeKind,
} from './glyphShape';

/**
 * From the shape of a letter to the job of cutting it.
 *
 * `glyphShape` answers "what is this letter made of", in em units and with no opinion
 * about anything. This module answers "so what do I do", which needs three things it
 * does not have: the real size on the workpiece, the tooling, and the direction of the
 * grain. Adding those turns a stroke into a cut — a length of trench of a known width
 * that will end up a known depth, meeting the grain at a known angle, to be worked in
 * a particular order and in a particular direction.
 *
 * A note on what is and is not asserted here. The geometry is exact: widths, depths,
 * arc radii, the angle every part of every stroke makes with the grain, and the points
 * along a curve where that angle passes through the grain direction. The *order* of
 * cutting is a convention, and it is stated as one. The *direction* of each cut is a
 * starting suggestion with a stated rule behind it, not a law, because which way a
 * given piece of timber wants to be cut depends on grain that runs out of the face at
 * an angle no drawing can know. The guide says as much where it says it: the practical
 * test at the bench is that a cut going the wrong way tears and fuzzes instead of
 * leaving a burnished wall, and the answer is to turn round and come back the other
 * way.
 */

export type GrainRelation = 'across' | 'oblique' | 'along';

export interface CutRun {
  /** Points along the centreline, in mm, in the order the tool travels. */
  path: Pt[];
  lengthMm: number;
  /** Smallest angle between this run and the grain, in degrees, 0–90. */
  grainDeg: number;
  relation: GrainRelation;
  /** Why the run starts here and goes this way. */
  note: string;
}

export interface PlannedCut {
  /** Position in the cutting order for this letter, 1-based. */
  order: number;
  kind: StrokeKind;
  /** Centreline in mm, relative to the top-left of the letter's ink. */
  path: Pt[];
  lengthMm: number;
  widthMinMm: number;
  widthMaxMm: number;
  widthMeanMm: number;
  /** Depth the tooling will actually reach at the widest point. */
  depthMm: number;
  /** Depth the geometry asks for before the depth limit is applied. */
  depthWantedMm: number;
  /** True when the cut is being held back from its natural depth. */
  depthLimited: boolean;
  /** Radius of the arc, in mm, for a curved cut. */
  radiusMm: number | null;
  closed: boolean;
  serifStart: boolean;
  serifEnd: boolean;
  runs: CutRun[];
  /** One line saying what this cut is and how to approach it. */
  advice: string;
}

export interface PlannedJunction extends Pt {
  widthMm: number;
  depthMm: number;
  arms: number;
}

export interface PlannedCounter extends Pt {
  /** Radius of the largest circle that fits, in mm. */
  radiusMm: number;
}

export interface LetterPlan {
  char: string;
  /** Ink size on the workpiece, in mm. */
  box: Rect;
  cuts: PlannedCut[];
  junctions: PlannedJunction[];
  counters: PlannedCounter[];
  /** Outline path data, at a thousand units to the em so it stays precise at any size. */
  outlinePath: string;
  /** Transform that puts `outlinePath` into this plan's millimetre space. */
  outlineTransform: string;
  totalCutLengthMm: number;
  narrowestMm: number;
  widestMm: number;
  deepestMm: number;
  tightestRadiusMm: number | null;
  /** 1 (easy) to 5 (leave until last), from the letter's own geometry. */
  difficulty: number;
  blank: boolean;
}

export interface PlanOptions {
  /** Em size in mm, straight from the layout. */
  fontSizeMm: number;
  carve: CarveParams;
  /** Direction the grain runs, in degrees clockwise from the workpiece's width. */
  grainDeg: number;
}

/** Below this angle to the grain a stroke is running with it rather than across it. */
const ALONG_LIMIT = 25;
/** Above this it is frankly across it. */
const ACROSS_LIMIT = 65;

const relationOf = (deg: number): GrainRelation =>
  deg <= ALONG_LIMIT ? 'along' : deg >= ACROSS_LIMIT ? 'across' : 'oblique';

/** Smallest angle between a direction and the grain line, 0–90 degrees. */
function angleToGrain(tx: number, ty: number, grainDeg: number): number {
  const g = (grainDeg * Math.PI) / 180;
  const dot = Math.abs(tx * Math.cos(g) + ty * Math.sin(g));
  return (Math.acos(Math.max(0, Math.min(1, dot))) * 180) / Math.PI;
}

/**
 * Split a stroke where the direction of cut has to change.
 *
 * The changeover points on a curve are where the stroke comes round to run along the
 * grain. On one side of such a point the tool is working into fibres that the wall
 * supports; on the other side it is working into fibres the wall has just released,
 * and that is where a cut runs on and tears. It is the reason a round letter is cut in
 * segments rather than in one sweep, and it is pure geometry — where those points fall
 * depends only on the shape of the letter and the direction the board's grain runs.
 *
 * A straight stroke keeps one relationship to the grain from end to end and so comes
 * back as a single run.
 */
function splitOnGrain(samples: Array<Pt & { tx: number; ty: number }>, grainDeg: number): number[] {
  const breaks: number[] = [];
  const g = (grainDeg * Math.PI) / 180;
  const gx = Math.cos(g);
  const gy = Math.sin(g);

  // The cross product against the grain changes sign exactly where the stroke turns
  // through the grain direction.
  let previous = samples[0].tx * gy - samples[0].ty * gx;
  for (let i = 1; i < samples.length; i++) {
    const cross = samples[i].tx * gy - samples[i].ty * gx;
    if (previous !== 0 && Math.sign(cross) !== Math.sign(previous)) {
      // Ignore a sign change that is only the ridge wobbling: require the stroke to
      // have properly turned through, not merely grazed, the grain line.
      const before = angleToGrain(samples[Math.max(0, i - 4)].tx, samples[Math.max(0, i - 4)].ty, grainDeg);
      const after = angleToGrain(
        samples[Math.min(samples.length - 1, i + 4)].tx,
        samples[Math.min(samples.length - 1, i + 4)].ty,
        grainDeg,
      );
      if (before > 8 && after > 8) breaks.push(i);
    }
    if (cross !== 0) previous = cross;
  }
  return breaks;
}

function runNote(relation: GrainRelation, split: boolean): string {
  if (split) {
    return relation === 'across'
      ? 'Direction changes here — the stroke has turned through the grain. Work away from this point.'
      : 'Direction changes here. Beyond this point the fibres run the other way under the tool.';
  }
  switch (relation) {
    case 'across':
      return 'Straight across the grain: the walls are end grain, so it wants a keen edge and a light cut. Set the ends in before you take any waste out.';
    case 'along':
      return 'Running with the grain: the risk is the cut splitting ahead of the tool. Take it shallow, and if it starts to lift rather than slice, turn round and come back the other way.';
    default:
      return 'Oblique to the grain, which is the kindest direction to cut in. Work downhill.';
  }
}

function buildRuns(
  samples: Array<Pt & { tx: number; ty: number }>,
  grainDeg: number,
  closed: boolean,
): CutRun[] {
  if (samples.length < 2) return [];
  const breaks = splitOnGrain(samples, grainDeg);
  const bounds = [0, ...breaks, samples.length - 1];
  const runs: CutRun[] = [];

  for (let i = 0; i < bounds.length - 1; i++) {
    const from = bounds[i];
    const to = bounds[i + 1];
    if (to - from < 2) continue;
    const slice = samples.slice(from, to + 1);

    let length = 0;
    let angleSum = 0;
    for (let k = 1; k < slice.length; k++) {
      length += Math.hypot(slice[k].x - slice[k - 1].x, slice[k].y - slice[k - 1].y);
    }
    for (const s of slice) angleSum += angleToGrain(s.tx, s.ty, grainDeg);
    const grain = angleSum / slice.length;
    const relation = relationOf(grain);

    runs.push({
      path: slice.map((s) => ({ x: s.x, y: s.y })),
      lengthMm: length,
      grainDeg: grain,
      relation,
      note: runNote(relation, i > 0),
    });
  }

  /**
   * A ring has no beginning, so the point the tracing happened to start at is not a
   * place to stop cutting. Where the first and last runs are two halves of one pass
   * either side of that seam, they are put back together.
   */
  if (closed && runs.length > 2) {
    const first = runs[0];
    const last = runs[runs.length - 1];
    runs.pop();
    const total = first.lengthMm + last.lengthMm;
    runs[0] = {
      path: last.path.concat(first.path.slice(1)),
      lengthMm: total,
      grainDeg: (first.grainDeg * first.lengthMm + last.grainDeg * last.lengthMm) / Math.max(total, 1e-9),
      relation: first.relation,
      note: runNote(first.relation, true),
    };
  }

  if (!runs.length) {
    let length = 0;
    for (let k = 1; k < samples.length; k++) {
      length += Math.hypot(samples[k].x - samples[k - 1].x, samples[k].y - samples[k - 1].y);
    }
    const grain = angleToGrain(samples[0].tx, samples[0].ty, grainDeg);
    runs.push({
      path: samples.map((s) => ({ x: s.x, y: s.y })),
      lengthMm: length,
      grainDeg: grain,
      relation: relationOf(grain),
      note: runNote(relationOf(grain), closed),
    });
  }
  return runs;
}

/**
 * The order to work in.
 *
 * This is a convention rather than a fact, and a common one: the long straight strokes
 * first, while the wood around them is still whole and there is most to hold on to;
 * then the diagonals; then the curves, which are the ones that want the most control;
 * then the short bars, and the serifs and terminals last of all, because a serif is
 * cut to fit the stroke it finishes rather than the other way about.
 *
 * Within a group the order runs left to right and top to bottom, which is simply the
 * order the eye reads them in and the order it is easiest not to lose your place in.
 */
const KIND_ORDER: Record<StrokeKind, number> = {
  stem: 0,
  diagonal: 1,
  curve: 2,
  bar: 3,
  serif: 4,
  dot: 5,
};

function adviceFor(cut: Omit<PlannedCut, 'advice' | 'order'>): string {
  const parts: string[] = [];

  if (cut.kind === 'curve' && cut.radiusMm) {
    parts.push(`An arc of about ${cut.radiusMm.toFixed(0)} mm radius`);
  } else if (cut.kind === 'stem') {
    parts.push('An upright');
  } else if (cut.kind === 'bar') {
    parts.push('A horizontal');
  } else if (cut.kind === 'diagonal') {
    parts.push('A diagonal');
  } else if (cut.kind === 'serif') {
    parts.push('A serif');
  } else {
    parts.push('A small round cut');
  }

  if (cut.runs.length > 1) {
    parts.push(`cut in ${cut.runs.length} runs, changing direction where it turns through the grain`);
  }
  if (cut.depthLimited) {
    parts.push(
      `held to ${cut.depthMm.toFixed(1)} mm by the depth limit, where the walls would meet at ${cut.depthWantedMm.toFixed(1)} mm`,
    );
  }
  if (cut.serifStart || cut.serifEnd) {
    parts.push(`${cut.serifStart && cut.serifEnd ? 'both ends flare' : 'one end flares'} into a serif`);
  }
  return `${parts.join(', ')}.`;
}

/** How much trouble a letter is likely to be, from its own geometry alone. */
function difficultyOf(plan: Omit<LetterPlan, 'difficulty'>): number {
  if (plan.blank) return 1;
  let score = 1;
  const cuts = plan.cuts.filter((c) => c.kind !== 'serif');

  if (cuts.length >= 4) score += 0.5;
  if (cuts.length >= 6) score += 0.5;
  if (cuts.some((c) => c.kind === 'curve')) score += 0.75;
  if (plan.junctions.length >= 2) score += 0.5;
  if (plan.counters.length >= 2) score += 0.5;
  // A letter whose thinnest part is a small fraction of its thickest is a letter with
  // a hairline in it, and hairlines are where beginners lose the arris.
  if (plan.widestMm > 0 && plan.narrowestMm / plan.widestMm < 0.4) score += 0.75;
  if (plan.tightestRadiusMm !== null && plan.tightestRadiusMm < plan.widestMm) score += 0.5;
  if (plan.cuts.some((c) => c.serifStart || c.serifEnd)) score += 0.25;

  return Math.max(1, Math.min(5, Math.round(score * 2) / 2));
}

/**
 * Work out how a single letter gets cut, at the size and in the timber it is going in.
 *
 * The expensive half — pulling the outline apart into strokes — is cached per typeface
 * inside `analyseGlyph`, so this is cheap to redo whenever the size, the tooling or the
 * grain direction changes.
 */
export function planLetter(font: Font, char: string, opts: PlanOptions): LetterPlan {
  const shape = analyseGlyph(font, char);
  return planFromShape(shape, opts);
}

export function planFromShape(shape: GlyphShape, opts: PlanOptions): LetterPlan {
  const s = opts.fontSizeMm;
  const { carve, grainDeg } = opts;

  if (shape.blank) {
    return {
      char: shape.char,
      box: { x: 0, y: 0, w: 0, h: 0 },
      cuts: [],
      junctions: [],
      counters: [],
      outlinePath: '',
      outlineTransform: '',
      totalCutLengthMm: 0,
      narrowestMm: 0,
      widestMm: 0,
      deepestMm: 0,
      tightestRadiusMm: null,
      difficulty: 1,
      blank: true,
    };
  }

  // Everything is reported relative to the top-left of the ink, which is the corner
  // the template's own measurements are taken from.
  const ox = shape.box.x * s;
  const oy = shape.box.y * s;

  const cuts: Array<Omit<PlannedCut, 'order'>> = shape.strokes.map((stroke: RawStroke) => {
    const samples = stroke.samples.map((p) => ({
      x: p.x * s - ox,
      y: p.y * s - oy,
      tx: p.tx,
      ty: p.ty,
    }));

    const widthMax = stroke.widthMax * s;
    const depthWanted = depthAt(widthMax / 2, { ...carve, maxDepthMm: Number.POSITIVE_INFINITY });
    const depth = depthAt(widthMax / 2, carve);

    const base = {
      kind: stroke.kind,
      path: samples.map((p) => ({ x: p.x, y: p.y })),
      lengthMm: stroke.length * s,
      widthMinMm: stroke.widthMin * s,
      widthMaxMm: widthMax,
      widthMeanMm: stroke.widthMean * s,
      depthMm: depth,
      depthWantedMm: depthWanted,
      depthLimited: depthWanted > depth + 0.05,
      radiusMm: stroke.radius === null ? null : stroke.radius * s,
      closed: stroke.closed,
      serifStart: stroke.startTerminal?.serifed ?? false,
      serifEnd: stroke.endTerminal?.serifed ?? false,
      runs: buildRuns(samples, grainDeg, stroke.closed),
    };
    return { ...base, advice: adviceFor(base) };
  });

  // Sort into a working order, then number them.
  const ordered = cuts
    .map((cut, index) => ({ cut, index }))
    .sort((a, b) => {
      const byKind = KIND_ORDER[a.cut.kind] - KIND_ORDER[b.cut.kind];
      if (byKind !== 0) return byKind;
      const ax = a.cut.path[0]?.x ?? 0;
      const bx = b.cut.path[0]?.x ?? 0;
      if (Math.abs(ax - bx) > 0.5) return ax - bx;
      return (a.cut.path[0]?.y ?? 0) - (b.cut.path[0]?.y ?? 0);
    })
    .map((entry, i): PlannedCut => ({ ...entry.cut, order: i + 1 }));

  const junctions: PlannedJunction[] = shape.junctions.map((j: Junction) => ({
    x: j.x * s - ox,
    y: j.y * s - oy,
    widthMm: j.width * s,
    depthMm: depthAt((j.width * s) / 2, carve),
    arms: j.arms,
  }));

  const counters: PlannedCounter[] = shape.counters.map((c: Counter) => ({
    x: c.x * s - ox,
    y: c.y * s - oy,
    radiusMm: c.radius * s,
  }));

  const draft: Omit<LetterPlan, 'difficulty'> = {
    char: shape.char,
    box: { x: 0, y: 0, w: shape.box.w * s, h: shape.box.h * s },
    cuts: ordered,
    junctions,
    counters,
    outlinePath: shape.path,
    outlineTransform: `translate(${-ox} ${-oy}) scale(${s / GLYPH_PATH_UNITS})`,
    totalCutLengthMm: shape.cutLength * s,
    narrowestMm: shape.widthMin * s,
    widestMm: shape.widthMax * s,
    deepestMm: ordered.reduce((deepest, c) => Math.max(deepest, c.depthMm), 0),
    tightestRadiusMm: shape.tightestRadius === null ? null : shape.tightestRadius * s,
    blank: false,
  };

  return { ...draft, difficulty: difficultyOf(draft) };
}
