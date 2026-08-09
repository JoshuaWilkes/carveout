/**
 * Timber, from a lettercarver's point of view.
 *
 * What makes a wood good to carve letters in is not what makes it good for anything
 * else. Three properties decide it, and hardness is only one of them:
 *
 *   - Evenness of texture. A ring-porous timber like oak or ash alternates soft early
 *     wood with hard late wood every few millimetres. A chisel crossing that boundary
 *     is pushed about by it, and a wall that should be flat comes out scalloped. A
 *     diffuse-porous timber — lime, walnut, cherry, maple — has no such alternation,
 *     and the tool goes where it is put.
 *   - Whether it holds an arris. The whole effect of an incised letter is two flat
 *     walls meeting in one crisp line, seen in raking light. Timber that crushes or
 *     crumbles rounds that line off and the letter goes dead.
 *   - Which way the fibres run. Interlocked grain — sapele, elm, iroko — reverses
 *     direction every few growth rings, so there is no "with the grain" to find: one
 *     stroke cuts sweetly and the next tears no matter which way it is approached.
 *
 * Hardness figures are Janka, in pounds-force, and are approximate: they vary with
 * density, moisture content and provenance, and different references disagree by ten
 * per cent or so. They are here to rank timbers against one another, not to be
 * measured against.
 *
 * `minCapHeightMm` is a rule of thumb rather than a measurement. It is the letter
 * height below which that timber's own texture starts to compete with the letterform —
 * coarse open-pored woods lose fine detail into their own pores long before close
 * even-textured ones do.
 */

export type TimberGrain = 'even' | 'ring-porous' | 'interlocked' | 'resinous';

export interface Timber {
  id: string;
  name: string;
  /** Alternative names it is sold under, for recognition. */
  also?: string;
  /** Janka hardness in lbf, approximate. */
  janka: number;
  grain: TimberGrain;
  /** 1 (a joy) to 5 (a fight), for carving letters by hand. */
  difficulty: number;
  /** Smallest capital height this timber will hold cleanly, as a rule of thumb. */
  minCapHeightMm: number;
  /** Suitable for outdoor signage without heroic finishing. */
  exterior: boolean;
  /** What it is like under the tool. */
  note: string;
  /** Anything that will catch you out. */
  caution?: string;
}

export const TIMBERS: Timber[] = [
  {
    id: 'lime',
    name: 'Lime',
    also: 'basswood, linden, Tilia',
    janka: 410,
    grain: 'even',
    difficulty: 1,
    minCapHeightMm: 12,
    exterior: false,
    note: 'The carver’s default, and deservedly so. Almost no figure, no hard and soft bands to steer the tool, and it cuts as sweetly across the grain as along it. If you have not carved letters before, learn on this.',
    caution:
      'Soft enough to bruise under a careless thumb, and too pale and too perishable for outdoor work.',
  },
  {
    id: 'jelutong',
    name: 'Jelutong',
    janka: 390,
    grain: 'even',
    difficulty: 1,
    minCapHeightMm: 12,
    exterior: false,
    note: 'Even softer and blander than lime, which is why pattern makers use it. Excellent for practice pieces and for proving a layout before you commit good timber.',
    caution: 'Latex traces can show as small dark streaks. No use outdoors.',
  },
  {
    id: 'butternut',
    name: 'Butternut',
    also: 'white walnut',
    janka: 490,
    grain: 'even',
    difficulty: 1,
    minCapHeightMm: 16,
    exterior: false,
    note: 'Soft, light and pleasant, with walnut’s pattern of figure at a fraction of the effort. A good second timber once lime feels too easy.',
  },
  {
    id: 'walnut',
    name: 'American black walnut',
    janka: 1010,
    grain: 'even',
    difficulty: 2,
    minCapHeightMm: 14,
    exterior: false,
    note: 'The best-looking incised lettering there is. Hard enough to hold a razor-sharp arris, even enough to cut predictably, and dark enough that the shadow in the cut reads from across a room.',
    caution: 'Needs genuinely sharp tools; it will not forgive a dull edge the way lime does.',
  },
  {
    id: 'cherry',
    name: 'Cherry',
    janka: 950,
    grain: 'even',
    difficulty: 2,
    minCapHeightMm: 14,
    exterior: false,
    note: 'Fine, close and even, and it holds detail beautifully. Darkens to a deep red-brown with age, which flatters carved work.',
    caution: 'Can burnish rather than cut if the edge is less than perfect.',
  },
  {
    id: 'sycamore',
    name: 'Sycamore',
    also: 'European plane, Acer pseudoplatanus',
    janka: 1050,
    grain: 'even',
    difficulty: 2,
    minCapHeightMm: 14,
    exterior: false,
    note: 'Very fine and even, almost white, and takes crisp detail. Traditional for anything that wants to look clean and undecorated.',
  },
  {
    id: 'mahogany',
    name: 'Honduran mahogany',
    janka: 800,
    grain: 'even',
    difficulty: 2,
    minCapHeightMm: 14,
    exterior: true,
    note: 'The classic timber for carved and gilded signboards: stable, moderately soft, even-textured and durable outdoors.',
    caution: 'Genuine mahogany, not the various substitutes sold under the name — see sapele.',
  },
  {
    id: 'softmaple',
    name: 'Soft maple',
    janka: 950,
    grain: 'even',
    difficulty: 2,
    minCapHeightMm: 14,
    exterior: false,
    note: 'Even and fine without hard maple’s punishing density. A sensible choice when you want a pale timber that still holds an edge on the cut.',
  },
  {
    id: 'tulipwood',
    name: 'Tulipwood',
    also: 'poplar, yellow poplar, Liriodendron',
    janka: 540,
    grain: 'even',
    difficulty: 2,
    minCapHeightMm: 20,
    exterior: false,
    note: 'Cheap, soft and widely available, so it is the usual first sign board. Even enough in texture to behave.',
    caution:
      'Slightly stringy: it fuzzes rather than severs if the tool is not sharp, and the green-grey streaks can be distracting under a clear finish.',
  },
  {
    id: 'obeche',
    name: 'Obeche',
    also: 'ayous, abachi',
    janka: 430,
    grain: 'interlocked',
    difficulty: 3,
    minCapHeightMm: 25,
    exterior: false,
    note: 'Soft and light, and cheap in wide boards.',
    caution: 'Open-textured and woolly, with mildly interlocked grain. It will not hold a fine arris.',
  },
  {
    id: 'teak',
    name: 'Teak',
    janka: 1000,
    grain: 'even',
    difficulty: 3,
    minCapHeightMm: 18,
    exterior: true,
    note: 'As durable outdoors as timber gets, and carves reasonably cleanly.',
    caution:
      'Contains silica, which takes the edge off a tool remarkably quickly — expect to strop several times a letter. The dust is a known sensitiser.',
  },
  {
    id: 'redcedar',
    name: 'Western red cedar',
    janka: 350,
    grain: 'ring-porous',
    difficulty: 3,
    minCapHeightMm: 40,
    exterior: true,
    note: 'The traditional exterior sign timber in North America: very light, very durable, and available in wide clear boards.',
    caution:
      'Soft, brittle and splintery, with a marked difference between early and late wood. Big letters only, and the dust is a respiratory sensitiser — wear a mask.',
  },
  {
    id: 'oak',
    name: 'Oak',
    also: 'European and American white oak',
    janka: 1200,
    grain: 'ring-porous',
    difficulty: 4,
    minCapHeightMm: 40,
    exterior: true,
    note: 'Durable, traditional and handsome, and the timber most people picture a carved sign in. Large lettering in oak is a fine thing.',
    caution:
      'Ring-porous with a hard late wood, so the tool is pushed about as it crosses each ring, and the big open pores swallow small detail. Not a first project, and not for small letters. Oak dust is a recognised carcinogen — extract it.',
  },
  {
    id: 'ash',
    name: 'Ash',
    janka: 1400,
    grain: 'ring-porous',
    difficulty: 4,
    minCapHeightMm: 40,
    exterior: false,
    note: 'Tough, pale and strong.',
    caution:
      'All of oak’s ring-porous difficulty with less of the reward, and harder work besides. Rarely the right choice for lettering.',
  },
  {
    id: 'beech',
    name: 'Beech',
    janka: 1300,
    grain: 'even',
    difficulty: 4,
    minCapHeightMm: 20,
    exterior: false,
    note: 'Fine and even in texture, and cheap.',
    caution:
      'Hard, and the ray fleck on a quartered face tears out in a way that is very hard to predict. It dulls edges fast for a diffuse-porous timber.',
  },
  {
    id: 'hardmaple',
    name: 'Hard maple',
    also: 'sugar maple',
    janka: 1450,
    grain: 'even',
    difficulty: 4,
    minCapHeightMm: 14,
    exterior: false,
    note: 'Holds the finest detail of any common timber and takes a glassy wall. If you want small crisp lettering and are prepared for the work, this is it.',
    caution: 'Genuinely hard going by hand. Expect a mallet and frequent stropping.',
  },
  {
    id: 'sapele',
    name: 'Sapele',
    janka: 1410,
    grain: 'interlocked',
    difficulty: 4,
    minCapHeightMm: 25,
    exterior: true,
    note: 'Sold as a mahogany substitute, and durable enough outdoors.',
    caution:
      'Strongly interlocked grain: the direction that cuts cleanly reverses every few millimetres, so there is no right way round to work. Not what its price suggests.',
  },
  {
    id: 'iroko',
    name: 'Iroko',
    janka: 1260,
    grain: 'interlocked',
    difficulty: 5,
    minCapHeightMm: 35,
    exterior: true,
    note: 'Very durable outdoors and often sold as a teak substitute.',
    caution:
      'Interlocked grain, deposits of silica-like stone that will chip an edge outright, and dust that is a well-known irritant and sensitiser.',
  },
  {
    id: 'elm',
    name: 'Elm',
    janka: 830,
    grain: 'interlocked',
    difficulty: 4,
    minCapHeightMm: 30,
    exterior: false,
    note: 'Handsome, with wild figure.',
    caution: 'Interlocked and unpredictable. Hard to get a clean wall on anything small.',
  },
  {
    id: 'douglasfir',
    name: 'Douglas fir',
    janka: 620,
    grain: 'resinous',
    difficulty: 4,
    minCapHeightMm: 45,
    exterior: true,
    note: 'Cheap, strong and available in large sizes.',
    caution:
      'A violent contrast between soft early wood and glass-hard late wood — the tool skates off the growth rings and the walls come out corrugated. Only worth it for very large, bold letters.',
  },
  {
    id: 'whitepine',
    name: 'White pine',
    janka: 380,
    grain: 'resinous',
    difficulty: 2,
    minCapHeightMm: 25,
    exterior: false,
    note: 'The old sign painter’s board: soft, cheap, and much better behaved than the yellow pines. Perfectly reasonable for a first practice sign.',
    caution: 'Knots and resin pockets. Cut around them or choose a clear board.',
  },
  {
    id: 'yellowpine',
    name: 'Southern yellow pine',
    janka: 800,
    grain: 'resinous',
    difficulty: 5,
    minCapHeightMm: 50,
    exterior: false,
    note: 'Strong and cheap.',
    caution:
      'The worst of both worlds for lettering: hard resinous late wood in bands, soft early wood between, and resin that gums the tool. Avoid.',
  },
  {
    id: 'karri',
    name: 'Karri',
    also: 'Eucalyptus diversicolor',
    janka: 2030,
    grain: 'interlocked',
    difficulty: 5,
    minCapHeightMm: 45,
    exterior: true,
    note: 'A dense, pale reddish Western Australian eucalypt with a fine even texture for its weight, and a beautiful thing when it is finished. It will hold a crisp arris — if you can get one on it.',
    caution:
      'Hard, and interlocked to wavy, which is the combination that punishes hand carving: the direction that cuts cleanly reverses every few millimetres, and the density means every cut is worked for. It blunts an edge quickly. Big bold lettering, a mallet, and a strop within reach.',
  },
  {
    id: 'jarrah',
    name: 'Jarrah',
    also: 'Eucalyptus marginata',
    janka: 1910,
    grain: 'interlocked',
    difficulty: 5,
    minCapHeightMm: 45,
    exterior: true,
    note: 'The other Western Australian classic: deep red-brown, very durable outdoors, and the traditional choice for anything that has to last a century.',
    caution:
      'As hard as karri and just as interlocked, with gum veins that will chip an edge without warning. Superb for a big weathered sign; miserable for fine work.',
  },
  {
    id: 'blackwood',
    name: 'Australian blackwood',
    also: 'Acacia melanoxylon',
    janka: 1160,
    grain: 'even',
    difficulty: 3,
    minCapHeightMm: 18,
    exterior: false,
    note: 'Much the kindest of the common Australian hardwoods to carve: moderately hard, fine and even in texture, and a warm golden brown that suits lettering. If you want an Australian timber and a good result, this is the one.',
    caution: 'Figured boards have interlocked patches that will tear whichever way you approach them.',
  },
  {
    id: 'holly',
    name: 'Holly',
    janka: 1020,
    grain: 'even',
    difficulty: 3,
    minCapHeightMm: 10,
    exterior: false,
    note: 'The whitest timber there is, very fine and even. Wonderful for small, precise work.',
    caution: 'Rarely available in any width, and it moves a great deal.',
  },
  {
    id: 'pear',
    name: 'Pear',
    janka: 1660,
    grain: 'even',
    difficulty: 3,
    minCapHeightMm: 8,
    exterior: false,
    note: 'Extremely fine and uniform, and it takes detail as small as you can cut. The traditional timber for wood engraving’s cousins, and superb for miniature lettering.',
    caution: 'Hard, expensive and only available in small sizes.',
  },
  {
    id: 'boxwood',
    name: 'Boxwood',
    janka: 2840,
    grain: 'even',
    difficulty: 4,
    minCapHeightMm: 5,
    exterior: false,
    note: 'The finest-textured carving timber in general use. Will hold detail far beyond what any other wood manages.',
    caution: 'Very hard, very expensive, and available only in small pieces.',
  },
];

export const findTimber = (id: string): Timber | undefined => TIMBERS.find((t) => t.id === id);

export const DEFAULT_TIMBER = 'lime';

/** Rough grouping for the picker, easiest first. */
export const timberGroups = (): Array<{ label: string; timbers: Timber[] }> => [
  {
    label: 'Kind to a beginner',
    timbers: TIMBERS.filter((t) => t.difficulty <= 2),
  },
  {
    label: 'Worth the extra care',
    timbers: TIMBERS.filter((t) => t.difficulty === 3),
  },
  {
    label: 'Hard work, or awkward',
    timbers: TIMBERS.filter((t) => t.difficulty >= 4),
  },
];

/**
 * Typical colours for the preview, so choosing a timber also sets the workpiece to
 * roughly the right shade. Only an impression — the photo path is there when it
 * matters.
 */
export const TIMBER_COLOUR: Record<string, { light: [number, number, number]; dark: [number, number, number] }> = {
  lime: { light: [232, 214, 176], dark: [198, 174, 133] },
  jelutong: { light: [230, 214, 184], dark: [200, 181, 148] },
  butternut: { light: [214, 184, 140], dark: [166, 132, 92] },
  walnut: { light: [140, 100, 66], dark: [78, 51, 33] },
  cherry: { light: [204, 138, 96], dark: [148, 84, 52] },
  sycamore: { light: [238, 226, 202], dark: [206, 190, 160] },
  mahogany: { light: [168, 96, 62], dark: [112, 57, 36] },
  softmaple: { light: [232, 214, 186], dark: [198, 176, 142] },
  tulipwood: { light: [216, 210, 176], dark: [162, 164, 132] },
  obeche: { light: [228, 208, 166], dark: [196, 174, 130] },
  teak: { light: [186, 146, 92], dark: [130, 96, 54] },
  redcedar: { light: [186, 130, 96], dark: [122, 74, 52] },
  oak: { light: [206, 174, 124], dark: [150, 116, 72] },
  ash: { light: [226, 206, 172], dark: [186, 162, 124] },
  beech: { light: [226, 196, 158], dark: [188, 152, 112] },
  hardmaple: { light: [238, 220, 188], dark: [206, 182, 146] },
  sapele: { light: [156, 88, 58], dark: [102, 52, 34] },
  iroko: { light: [176, 138, 84], dark: [118, 88, 48] },
  elm: { light: [190, 154, 106], dark: [136, 102, 64] },
  douglasfir: { light: [226, 182, 132], dark: [164, 106, 66] },
  whitepine: { light: [238, 218, 172], dark: [206, 180, 128] },
  yellowpine: { light: [232, 198, 138], dark: [174, 122, 66] },
  karri: { light: [206, 152, 122], dark: [152, 96, 72] },
  jarrah: { light: [150, 74, 56], dark: [96, 42, 32] },
  blackwood: { light: [186, 140, 88], dark: [124, 84, 48] },
  holly: { light: [246, 242, 230], dark: [216, 210, 194] },
  pear: { light: [216, 178, 140], dark: [176, 134, 98] },
  boxwood: { light: [238, 216, 158], dark: [206, 180, 118] },
};
