/**
 * What to actually do, and why.
 *
 * The rest of this application is arithmetic: it can tell you that a stroke is 9.4 mm
 * wide and will therefore finish 8.1 mm deep with a 60° wall, and it can tell you that
 * the bowl of your G is an arc of 31 mm radius. None of that helps if nobody has told
 * you that the two walls of a V cut are cut as two separate operations, or that a
 * serif is cut after the stroke it belongs to and not before.
 *
 * So this is the written half of the guide, kept as data so the app can pick out the
 * parts that apply to a particular design rather than presenting an undifferentiated
 * wall of text.
 *
 * On authority: the geometry elsewhere in this app is exact and can be checked. The
 * craft below is the ordinary consensus of hand lettercarving as it is taught, and it
 * is written the way a competent colleague would tell you rather than the way a
 * textbook would. Where teachers genuinely disagree — and they do, particularly about
 * whether to use a V tool at all — both positions are given. Where something depends
 * on the board in front of you and cannot be known in advance, it says so instead of
 * inventing a rule.
 */

export interface Step {
  title: string;
  body: string;
  /** The thing that goes wrong here if it goes wrong. */
  watch?: string;
}

export interface Stage {
  id: string;
  title: string;
  /** One line on what this stage is for. */
  summary: string;
  steps: Step[];
}

export const PROCESS: Stage[] = [
  {
    id: 'stock',
    title: 'Prepare the board',
    summary: 'Everything downstream assumes a flat, finished face and a known grain direction.',
    steps: [
      {
        title: 'Work to a finished surface first',
        body: 'Plane, scrape or sand the face to its final finish before you mark anything out. The face is the datum every cut is measured down from, and it is the surface the arris of each letter meets — once letters are cut you can no longer touch it without damaging them.',
        watch:
          'Sanding after carving is the single most common way to ruin a finished piece: abrasive rounds over the sharp edge where the wall meets the face, and that edge is the whole effect.',
      },
      {
        title: 'Find the grain and note which way it runs',
        body: 'Look along the face in raking light. The grain direction is the one thing the template cannot know, and it decides which way half the cuts are made. Tell the app about it in the Carving panel so the letter plates show it.',
      },
      {
        title: 'Choose the face for the light',
        body: 'An incised letter is read entirely by the shadow inside it. If the piece will hang in a fixed position, work out where the light will come from and check the preview under that direction before committing.',
      },
      {
        title: 'Consider a practice board',
        body: 'Cut two or three letters of the same size, in the same timber, before starting the real piece. An hour spent here is worth more than any amount of reading, and it tells you whether your chosen letter size is realistic for your tools.',
      },
    ],
  },
  {
    id: 'setout',
    title: 'Set out the lettering',
    summary: 'Getting the drawing onto the wood accurately, without losing the sharp face.',
    steps: [
      {
        title: 'Check the printed template measures true',
        body: 'The template carries a calibration square. Measure it before you do anything else. If it is wrong, the printer has scaled the sheet and every dimension on it is wrong with it.',
      },
      {
        title: 'Square off two datum edges',
        body: 'Pick a left edge and a top edge and work everything from those two, using the marking-out schedule on the Template tab. Measuring each line from the one above it accumulates error; measuring everything from one datum does not.',
      },
      {
        title: 'Mark the baselines and cap lines first',
        body: 'Rule them right across the board in pencil, lightly. Letters sit on lines; if the lines are right, small errors in individual letters disappear, and if the lines are wrong nothing can save it.',
      },
      {
        title: 'Transfer the letterforms',
        body: 'Four ways, in rough order of how much most carvers like them. (1) Carbon or graphite paper under the printed sheet, drawn over with a hard pencil — quick, accurate, and the lines wipe off. (2) Rub soft pencil over the back of the printout and trace through, which avoids buying anything. (3) Spray-mount the paper straight onto the board and carve through it, peeling it away as you go — very accurate, no transfer error at all, but you cannot see the grain while you work. (4) Draw the letters freehand from the measurements, which is how it was done for two thousand years and is the only one that gets better with practice.',
        watch:
          'Whatever you use, register it to your two datum edges and tape it down along one edge so you can lift and check without losing position.',
      },
      {
        title: 'Look at it before you cut it',
        body: 'Stand the board up and walk away from it. Spacing errors that are invisible at arm’s length are obvious at three metres, and this is the last moment at which they cost nothing.',
      },
    ],
  },
  {
    id: 'cutting',
    title: 'Cut the letters',
    summary: 'The V-incised cut, in the order it is made.',
    steps: [
      {
        title: 'Understand what you are making',
        body: 'An incised letter is a trench with two flat walls meeting in a line along its centre. That centre line is the deepest part and runs down the middle of the stroke; the walls rise from it to meet the face exactly on the drawn edges of the letter. You are not cutting the outline — you are cutting two sloping planes whose intersection is the middle of the stroke.',
      },
      {
        title: 'The depth is not yours to choose',
        body: 'Once you fix the angle of the walls, the depth follows from the width of the stroke: a wider stroke has to be deeper for its walls to meet in the middle at the same angle. This is why a letter with strokes of different widths has cuts of different depths, and why the deepest point of the whole letter is wherever two strokes cross. The guide gives you the figure for every stroke.',
        watch:
          'If you hold every cut to the same depth regardless of width, the wall angle changes from stroke to stroke and the letter looks wrong under raking light without it being obvious why.',
      },
      {
        title: 'Set in the ends',
        body: 'Before removing any waste, stab the ends of each stroke — the flat top of a T, the ends of a serif — straight down along the drawn line, on the line and no further. This severs the fibres so that when the waste comes out it breaks at the stop cut instead of running on past it.',
        watch:
          'Do not stab deeper than the cut will finish, and never stab past a corner into an adjoining stroke. Both leave a mark in the finished face that cannot be removed.',
      },
      {
        title: 'Take the centre out',
        body: 'Two schools here, and both are respectable. With a V tool: run a shallow groove down the middle of the stroke first, freehand or against the drawn centre, then open the walls out to the lines with a chisel. Without one — which is how it is most often taught for Roman capitals — go straight to the walls with a chisel, taking the waste out in two or three passes from each side and letting the trench find its own depth as the walls approach each other.',
        watch:
          'The V tool is quicker and gives a guaranteed straight centre, but its walls are fixed at the tool’s angle, and it tears badly the moment it meets grain running the wrong way. On a curve most carvers put it down.',
      },
      {
        title: 'Cut the walls to the line',
        body: 'Each wall is cut as its own operation, from the surface down towards the centre. Work to the drawn line and stop at it; the last pass should be a single clean slice that leaves a burnished surface, not a series of nibbles.',
      },
      {
        title: 'Meet the centre exactly',
        body: 'The two walls must meet in one line at the bottom. If one is cut deeper than the other, the centre line wanders off the middle of the stroke and the letter looks lopsided in raking light even though its outline is perfect.',
      },
      {
        title: 'Cut the mitres where strokes meet',
        body: 'Where two strokes join — the apex of an A, the junction of a K, the crotch of a Y, a bowl meeting a stem — the trenches have to run into one another cleanly, and the little sloping facet that joins them is cut last, working into the corner from both sides. This is the hardest part of any letter and the part worth practising on its own.',
        watch:
          'Always cut *into* a corner, never out of it. Cutting outwards from a corner runs the tool along the grain and splits the wood past the letter.',
      },
      {
        title: 'Serifs last',
        body: 'A serif is cut after the stroke it finishes, because it is shaped to meet that stroke and not the other way about. Set in the outer end, then cut the small sloping walls to run into the walls of the main stroke.',
      },
    ],
  },
  {
    id: 'grain',
    title: 'Read the grain',
    summary: 'The one thing that decides which way a cut is made.',
    steps: [
      {
        title: 'The rule',
        body: 'Cut downhill. Wood fibres are bundles of straws; a tool travelling so that it severs them leaves a clean burnished wall, and a tool travelling so that it lifts them splits the wood ahead of the edge and takes a chunk out below the surface you meant to leave.',
      },
      {
        title: 'Straight strokes across the grain',
        body: 'An upright on a normally-grained board crosses the fibres, so both walls are end grain. These cut cleanly in either direction but need a genuinely sharp edge — a dull tool crushes end grain rather than slicing it, and it shows.',
      },
      {
        title: 'Straight strokes along the grain',
        body: 'A horizontal stroke on a normally-grained board runs with the fibres, and here direction matters. Which direction is right depends on how the grain runs out of the face in that part of that board, which no drawing can tell you. Start a cut, and if it lifts and fuzzes rather than slicing, stop, turn round and come back the other way.',
      },
      {
        title: 'Curves',
        body: 'A curve meets the grain at every angle in turn, so no single direction works for the whole of it. The direction has to change where the stroke comes round to run along the grain — and the letter plates in this guide mark those points, because they are pure geometry: they depend only on the shape of the letter and which way you told the app the grain runs. Work away from each marked point rather than through it.',
        watch:
          'This is why a round letter takes four cuts a side rather than one, and why an O is a harder letter than an H despite having fewer strokes.',
      },
      {
        title: 'What tear-out looks like',
        body: 'A wall that should be glassy comes back matt and woolly, or a flake lifts out below the line and leaves a divot in the wall. The moment you see it, stop: it gets worse, not better, and the fix is to approach from the other end.',
      },
    ],
  },
  {
    id: 'finish',
    title: 'Finish',
    summary: 'What goes into the cut, and what must not go over it.',
    steps: [
      {
        title: 'Do not sand',
        body: 'Not the letters, not the face around them. If the face needs attention, use a cabinet scraper and keep well away from the arrises.',
      },
      {
        title: 'Seal before you paint',
        body: 'If letters are to be painted, seal the timber first — a thin coat of shellac or the finish itself. Paint applied to bare wood wicks along the fibres out of the cut and leaves a fuzzy edge that no amount of care will straighten.',
      },
      {
        title: 'Paint',
        body: 'Traditional sign lettering is filled with oil-based lettering enamel, which flows well and holds a clean edge off a fine brush. Two thin coats beat one thick one. Wipe any overrun immediately, while it will still come off the sealed face.',
      },
      {
        title: 'Or leave it bare',
        body: 'An incised letter needs no paint at all: the shadow does the work. Oil or wax the whole piece and let the raking light read it. This is the most forgiving option and often the best-looking.',
      },
      {
        title: 'Gilding',
        body: 'Gold leaf over an oil size in the cut is the traditional treatment for exterior signboards and is spectacularly durable. It is a separate craft with its own learning curve — worth knowing it exists, not worth attempting on your first piece.',
      },
      {
        title: 'Exterior work',
        body: 'Water sits in an incised letter. Choose a durable timber, avoid a flat upward-facing board, and finish everything including the back and edges before it goes outside.',
      },
    ],
  },
];

/* --------------------------------------------------------------------------
 * Tools
 * ------------------------------------------------------------------------ */

export interface Tool {
  name: string;
  /** What it is for in lettering specifically. */
  use: string;
  /** Typical sizes worth owning. */
  sizes?: string;
  /** Part of a genuinely minimal kit. */
  essential: boolean;
}

export const TOOLS: Tool[] = [
  {
    name: 'Straight chisel (No. 1)',
    use: 'The main tool for V-incised lettering. Sets in the ends of strokes and cuts both walls of every straight cut. If you buy nothing else, buy these.',
    sizes: '6 mm and 12 mm cover most work; add 3 mm for small lettering and 20 mm for large.',
    essential: true,
  },
  {
    name: 'Skew chisel (No. 2)',
    use: 'Gets into the corners a square edge cannot reach, and slices rather than chops when working along the grain. Indispensable for mitres where strokes meet.',
    sizes: '6 mm and 12 mm, ideally a pair skewed each way.',
    essential: true,
  },
  {
    name: 'Shallow gouge (No. 3–4)',
    use: 'Cuts the walls of gentle curves — the bowls of B, D, P, R and the sides of an O — where a flat chisel would leave facets.',
    sizes: '10–16 mm.',
    essential: true,
  },
  {
    name: 'Medium gouge (No. 6–7)',
    use: 'Tighter curves: the small bowls of lowercase letters, the inside of a C or S, the counters of an 8.',
    sizes: '6–12 mm.',
    essential: true,
  },
  {
    name: 'V tool / parting tool',
    use: 'Runs the centre groove of a stroke in one pass. Fast and a great confidence builder on straight strokes across the grain; much less use on curves and on anything where the grain reverses.',
    sizes: '60° included angle is the general-purpose one; 6–10 mm wide.',
    essential: false,
  },
  {
    name: 'Fishtail chisel',
    use: 'A chisel whose blade narrows behind the edge, so it reaches into an acute corner — the apex of an A, the crotch of a Y — without the shoulders fouling the walls.',
    sizes: '6–12 mm.',
    essential: false,
  },
  {
    name: 'Carver’s mallet',
    use: 'For setting in, and for taking waste out of anything harder than lime. A round head lets you strike without looking at it.',
    sizes: '400–700 g. Heavier than feels right at first.',
    essential: false,
  },
  {
    name: 'Bench knife',
    use: 'Fine severing cuts and cleaning up the very points of serifs, where no chisel will fit.',
    essential: false,
  },
  {
    name: 'Strop and honing compound',
    use: 'Not optional. Carving tools are stropped constantly — every few minutes of cutting — and a stropped edge is the difference between a wall that shines and one that fuzzes.',
    essential: true,
  },
  {
    name: 'Slipstones',
    use: 'Shaped stones for honing the inside of a gouge or V tool, which a flat stone cannot reach.',
    essential: false,
  },
  {
    name: 'Holding — bench dogs, a vice, or a carver’s screw',
    use: 'Both hands are on the tool, so the work has to hold itself. Whatever you use, it must not mark the face.',
    essential: true,
  },
];

/* --------------------------------------------------------------------------
 * Matching a gouge to a curve
 * ------------------------------------------------------------------------ */

/**
 * Gouges are sold by "sweep": a number that says how much of a circle the cutting edge
 * describes. The trouble with turning that into a radius is that the numbering is a
 * nineteenth-century Sheffield convention rather than a standard, and the makers
 * differ — a Pfeil No. 7 and an Ashley Iles No. 7 of the same width do not cut quite
 * the same arc.
 *
 * Rather than print a table that will be wrong for somebody's tools, the guide takes
 * the other route: it tells you the radius of every arc in your lettering, and prints a
 * gauge of arcs at known radii for you to hold your own gouges against once. After
 * that the radii mean something exact for the tools you actually own.
 *
 * These arc angles are the usual approximations, and are here only to give the gauge a
 * sensible set of radii to draw and to let the app say roughly what to reach for.
 */
export const SWEEP_ARC_DEG: Record<number, number> = {
  3: 40,
  4: 55,
  5: 72,
  6: 90,
  7: 115,
  8: 145,
  9: 180,
};

/** Radius of the arc a gouge of this sweep and width cuts, in mm. */
export function sweepRadius(sweep: number, widthMm: number): number | null {
  const arc = SWEEP_ARC_DEG[sweep];
  if (!arc) return null;
  return widthMm / (2 * Math.sin((arc * Math.PI) / 360));
}

/** Radii to print on the arc gauge, in mm — a useful spread for lettering. */
export const GAUGE_RADII_MM = [3, 4, 5, 6, 8, 10, 13, 16, 20, 25, 32, 40, 50, 65, 80];

/* --------------------------------------------------------------------------
 * Sharpening, safety and the mistakes everybody makes
 * ------------------------------------------------------------------------ */

export interface Note {
  title: string;
  body: string;
}

export const SHARPENING: Note[] = [
  {
    title: 'Sharper than you think',
    body: 'A carving edge should shave hair off your arm and cut end grain without being pushed. Most tear-out that gets blamed on grain is a dull tool.',
  },
  {
    title: 'Strop constantly',
    body: 'Every few minutes, on leather with a fine compound. Twenty seconds of stropping saves ten minutes of grinding and keeps the edge from ever getting properly dull.',
  },
  {
    title: 'Bevel angle',
    body: 'Around 20° for soft even timbers like lime, nearer 25–30° for hard or abrasive ones like maple, oak or teak. A shallower bevel cuts better and lasts less long; match it to what you are actually carving.',
  },
  {
    title: 'Inside faces matter',
    body: 'The inside of a gouge or V tool needs honing too, with a slipstone. A wire edge left on the inside is invisible and will not cut.',
  },
];

export const SAFETY: Note[] = [
  {
    title: 'Both hands behind the edge',
    body: 'One hand drives, the other controls and brakes. Nothing goes in front of the cutting edge, ever — the cut that gets you is the one where the tool suddenly stops resisting.',
  },
  {
    title: 'Clamp the work, not the timber to yourself',
    body: 'If you are holding the board with one hand you are carving one-handed, which is both worse work and the usual way people get cut.',
  },
  {
    title: 'A sharp tool is the safe one',
    body: 'Dull tools need force, force makes them slip, and a slipping tool goes wherever the force was pointing.',
  },
  {
    title: 'Dust',
    body: 'Hand carving makes chips rather than dust, which is one of its pleasures — but oak, iroko, western red cedar and teak all have dust worth not breathing when you do sand or scrape.',
  },
];

export const MISTAKES: Note[] = [
  {
    title: 'Sanding the finished carving',
    body: 'Rounds the arris where wall meets face and kills the shadow line. Finish the surface first; never touch it afterwards.',
  },
  {
    title: 'Letters too small for the tools',
    body: 'If the narrowest part of a letter is narrower than your narrowest chisel, that part cannot be cut cleanly. Go bigger, or change to a face with less contrast between thick and thin.',
  },
  {
    title: 'Cutting outwards from a corner',
    body: 'Splits the wood past the end of the letter. Always work into a corner from both sides.',
  },
  {
    title: 'Uneven wall angles',
    body: 'Holding every cut to the same depth regardless of stroke width. The depth follows the width; let it.',
  },
  {
    title: 'Setting in too deep',
    body: 'A stop cut deeper than the finished trench leaves a visible line in the wall that no amount of paring removes.',
  },
  {
    title: 'Starting with the hardest letter',
    body: 'Cut a practice board, and on the real piece do the easy letters first while your hand settles. The guide ranks the letters in your text for exactly this.',
  },
  {
    title: 'Working from a scaled printout',
    body: 'Check the calibration square. A sheet printed at 96% looks perfectly convincing and is wrong by 4 mm in every 100.',
  },
  {
    title: 'Choosing timber by looks alone',
    body: 'Ring-porous and interlocked timbers fight you the whole way. If it is your first piece, use lime and accept that it is boring.',
  },
];

/**
 * A very rough sense of how long it takes.
 *
 * Wildly variable — with timber, letter size, tooling and above all practice — so this
 * is deliberately given as a range and rounded hard. Its purpose is to stop somebody
 * starting a sixty-letter sign on a Sunday afternoon, not to schedule anything.
 */
export function estimateMinutes(
  totalCutLengthMm: number,
  letterCount: number,
  timberDifficulty: number,
): { low: number; high: number } {
  // A beginner cutting clean walls manages of the order of a centimetre of finished
  // trench a minute in easy timber, plus a fixed cost per letter for setting in,
  // mitres and standing back to look at it.
  const perMm = 0.1 * (0.75 + timberDifficulty * 0.25);
  const perLetter = 3 * (0.75 + timberDifficulty * 0.25);
  const base = totalCutLengthMm * perMm + letterCount * perLetter;
  return { low: Math.round(base * 0.6), high: Math.round(base * 1.8) };
}
