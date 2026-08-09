import type { CarveParams } from '../carveSurface';
import type { Layout } from '../textLayout';
import type { LetterPlan } from './carvePlan';
import { estimateMinutes } from './technique';
import type { Timber } from './timber';

/**
 * The part of the guide that is about *your* piece.
 *
 * General advice about lettercarving is easy to come by and easy to ignore. What is
 * harder to find, and what the app is uniquely placed to give, is the specific
 * consequence of the specific choices already made: that this face at this size puts a
 * 0.6 mm hairline in the R, which no chisel will cut; that this depth limit stops the
 * walls of the widest stroke ever meeting; that this counter is too small to get a
 * gouge into.
 *
 * Every rule here fires off a measurement taken from the design, and every message
 * says both the number and what to do about it. Nothing fires speculatively — a piece
 * with no problems produces no warnings, so the ones that do appear are worth reading.
 */

export type AdviceLevel = 'stop' | 'warn' | 'note';

export interface Advice {
  level: AdviceLevel;
  title: string;
  body: string;
}

export interface AdviceInput {
  layout: Layout | null;
  plans: LetterPlan[];
  carve: CarveParams;
  timber: Timber;
  thicknessMm: number;
  /** Formats a length in the user's chosen unit. */
  fmt: (mm: number) => string;
  fontName: string;
}

/**
 * The narrowest cut a sharp chisel will leave a clean wall in. Below about this the
 * two walls of the V meet before either has a flat face worth the name, and the cut
 * degenerates into a scratch.
 */
const NARROWEST_PRACTICAL_MM = 1.5;
/** Below this a counter is too small to get any normal tool into. */
const TIGHTEST_COUNTER_MM = 2;

export function adviseCarving(input: AdviceInput): Advice[] {
  const { layout, plans, carve, timber, thicknessMm, fmt } = input;
  const out: Advice[] = [];
  const real = plans.filter((p) => !p.blank && p.cuts.length > 0);
  if (!layout || !real.length) return out;

  const narrowest = Math.min(...real.map((p) => p.narrowestMm));
  const widest = Math.max(...real.map((p) => p.widestMm));
  const deepest = Math.max(...real.map((p) => p.deepestMm));
  const totalCut = real.reduce((sum, p) => sum + p.totalCutLengthMm, 0);

  /* --- can it physically be cut? ---------------------------------------- */

  if (narrowest < NARROWEST_PRACTICAL_MM) {
    const worst = real.reduce((a, b) => (a.narrowestMm <= b.narrowestMm ? a : b));
    out.push({
      level: narrowest < NARROWEST_PRACTICAL_MM * 0.6 ? 'stop' : 'warn',
      title: `The thinnest part of your lettering is ${fmt(narrowest)}`,
      body: `It is in the “${worst.char}”. Below about ${fmt(NARROWEST_PRACTICAL_MM)} the two walls of a V cut meet before either is a flat face, and the stroke comes out as a scratch rather than a carved line. Either raise the letter height, or change to a face with less difference between its thick and thin strokes — ${input.fontName} has a ratio of ${(widest / Math.max(narrowest, 0.01)).toFixed(1)} to 1.`,
    });
  }

  const tightCounters = real
    .flatMap((p) => p.counters.map((c) => ({ char: p.char, r: c.radiusMm })))
    .filter((c) => c.r < TIGHTEST_COUNTER_MM);
  if (tightCounters.length) {
    const chars = Array.from(new Set(tightCounters.map((c) => c.char))).join(', ');
    out.push({
      level: 'warn',
      title: 'Some enclosed spaces are too small for a tool',
      body: `The counters in ${chars} come down to ${fmt(Math.min(...tightCounters.map((c) => c.r)) * 2)} across. You will not get a gouge in there — those will have to be cut with the point of a knife, or the lettering made larger.`,
    });
  }

  const tightest = real
    .map((p) => p.tightestRadiusMm)
    .filter((r): r is number => r !== null);
  if (tightest.length) {
    const min = Math.min(...tightest);
    if (min < 3) {
      out.push({
        level: 'note',
        title: `Tightest curve is ${fmt(min)} radius`,
        body: 'That is tighter than most lettering gouges. Either work it with the corner of a skew chisel in short cuts, or accept a slight flat there.',
      });
    }
  }

  /* --- tooling and depth -------------------------------------------------- */

  const limited = real.flatMap((p) => p.cuts.filter((c) => c.depthLimited));
  if (limited.length) {
    const worst = limited.reduce((a, b) => (a.depthWantedMm >= b.depthWantedMm ? a : b));
    out.push({
      level: 'warn',
      title: 'The depth limit is stopping the walls meeting',
      body: `${limited.length} cut${limited.length === 1 ? '' : 's'} want${limited.length === 1 ? 's' : ''} to go deeper than the ${fmt(carve.maxDepthMm)} limit — the widest asks for ${fmt(worst.depthWantedMm)}. Held back, its walls never reach a centre line and it finishes with a flat bottom instead of a mitre. Raise the depth limit, or open the tool angle out so the same width finishes shallower.`,
    });
  }

  if (deepest > thicknessMm * 0.5) {
    out.push({
      level: deepest > thicknessMm * 0.7 ? 'stop' : 'warn',
      title: `Cutting ${fmt(deepest)} into ${fmt(thicknessMm)} of timber`,
      body:
        deepest > thicknessMm * 0.7
          ? 'That is most of the way through the board. Use thicker stock, smaller letters, or a wider tool angle.'
          : 'Over half the thickness. It will hold, but the board will be noticeably weakened along the line of the lettering, and any movement will show.',
    });
  }

  if (carve.profile === 'v' && carve.bitAngle < 45) {
    out.push({
      level: 'note',
      title: `A ${carve.bitAngle}° tool cuts deep`,
      body: `At that angle a ${fmt(widest)} stroke finishes ${fmt(deepest)} deep. Traditional Roman lettering is usually cut nearer 60°, which is shallower, stronger and easier to keep even.`,
    });
  }

  if (carve.profile !== 'v' && carve.mode === 'incised') {
    out.push({
      level: 'note',
      title: 'A rounded or flat bottom is not traditional for lettering',
      body: 'Incised letters are normally V-cut: two flat walls meeting in a line, which is what throws the crisp shadow. A round-bottomed groove reads much softer, and a flat-bottomed one needs the walls cut separately anyway.',
    });
  }

  /* --- the timber --------------------------------------------------------- */

  if (layout.capHeightMm < timber.minCapHeightMm) {
    out.push({
      level: 'warn',
      title: `${timber.name} will struggle at ${fmt(layout.capHeightMm)} capitals`,
      body: `Its texture starts to compete with the letterform below about ${fmt(timber.minCapHeightMm)}. ${timber.caution ?? timber.note}`,
    });
  }

  if (timber.grain === 'ring-porous') {
    out.push({
      level: 'note',
      title: `${timber.name} is ring-porous`,
      body: 'Hard late wood alternates with soft early wood every few millimetres, so the tool is pushed about as it crosses each ring and the walls tend to come out scalloped. Keep the letters large and the tools very sharp.',
    });
  } else if (timber.grain === 'interlocked') {
    out.push({
      level: 'note',
      title: `${timber.name} has interlocked grain`,
      body: 'The direction that cuts cleanly reverses every few millimetres, so there is no right way round to work. Expect to change direction often and to take lighter cuts than the timber’s hardness suggests.',
    });
  }

  if (timber.janka >= 1500) {
    out.push({
      level: 'note',
      title: `${timber.name} is hard going by hand`,
      body: `Around ${timber.janka} lbf on the Janka scale — roughly ${(timber.janka / 410).toFixed(1)} times lime. Expect to use a mallet for the setting-in and most of the waste removal rather than hand pressure, and to strop several times per letter. Bevels nearer 25–30° will stand up better than the 20° that suits soft timber.`,
    });
  }

  if (timber.difficulty >= 4) {
    out.push({
      level: 'note',
      title: `${timber.name} is not a first-project timber`,
      body: `${timber.caution ?? timber.note} If this is your first carved lettering, cut the same design in lime first — it costs an afternoon and teaches you the letterforms without the timber fighting you.`,
    });
  }

  /* --- the job ------------------------------------------------------------ */

  const letters = real.length;
  const time = estimateMinutes(totalCut, letters, timber.difficulty);
  out.push({
    level: 'note',
    title: `About ${fmt(totalCut)} of trench to cut`,
    body: `Across ${letters} distinct letter${letters === 1 ? '' : 's'}. At a beginner’s pace in ${timber.name.toLowerCase()} that is somewhere between ${formatHours(time.low)} and ${formatHours(time.high)} of actual cutting — very rough, and it gets much faster with practice.`,
  });

  const hardest = real.reduce((a, b) => (a.difficulty >= b.difficulty ? a : b));
  if (hardest.difficulty >= 3.5) {
    out.push({
      level: 'note',
      title: `“${hardest.char}” is the awkward one`,
      body: 'Leave it until your hand has settled, and cut a spare on a practice board first. The letter plates below are ordered so the straightforward letters come first.',
    });
  }

  return out;
}

function formatHours(minutes: number): string {
  if (minutes < 90) return `${Math.max(5, Math.round(minutes / 5) * 5)} minutes`;
  const hours = minutes / 60;
  return `${hours < 4 ? hours.toFixed(1) : Math.round(hours)} hours`;
}
