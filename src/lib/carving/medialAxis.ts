/**
 * The line down the middle of a stroke.
 *
 * A V-incised letter is a trench with two sloping walls meeting in a line along the
 * middle of each stroke. So the useful skeleton of a letter — for a carver, as opposed
 * to for a printer — is its medial axis: the ridge of the distance-to-the-nearest-edge
 * field. The height of that ridge at any point is the half-width of the stroke there,
 * which is precisely what fixes the depth.
 *
 * What the ridge *is* depends on how you work. Cut the usual way, in from each drawn
 * edge with a chisel, and it is the mitre — the line the two walls converge on, which
 * appears when they meet rather than being cut directly. Cut with a parting tool and
 * it is the groove you run first. Either way it is the same line and the same depth;
 * only the order of operations differs, which is why the geometry here is indifferent
 * to the choice and only the guide's wording changes with it.
 *
 * Thinning is Zhang–Suen, which is the standard way of getting a one-pixel-wide,
 * topologically faithful skeleton: it never breaks a connected stroke and never
 * closes a counter, so an O comes out as a ring and an A comes out with its
 * triangle intact. The distance field is then sampled along the result to give each
 * point of the ridge its radius.
 *
 * The raw skeleton of any real letterform carries spurs — the medial axis of a
 * blunt stroke end genuinely does fork into a little Y, and every serif adds
 * another. Those are artefacts of the geometry rather than separate cuts, so the
 * graph is pruned before anyone is told to pick up a chisel.
 */

export interface SkelPt {
  /** Raster pixels. */
  x: number;
  y: number;
  /** Distance to the nearest edge of the letter, in raster pixels. */
  r: number;
}

export interface SkeletonNode {
  x: number;
  y: number;
  /** Number of branch ends meeting here; a loop back to the same node counts twice. */
  degree: number;
}

export interface SkeletonBranch {
  /** Index into `nodes`. Both ends are the same node for a closed ring. */
  from: number;
  to: number;
  /** Ordered ridge points, running from `from` to `to`. */
  pts: SkelPt[];
  /** Path length in pixels. */
  length: number;
}

export interface Skeleton {
  nodes: SkeletonNode[];
  branches: SkeletonBranch[];
}

/* --------------------------------------------------------------------------
 * Thinning
 * ------------------------------------------------------------------------ */

/**
 * Zhang–Suen thinning. Returns a new mask holding a one-pixel-wide skeleton.
 *
 * The border row and column are treated as background, which is why the raster is
 * padded: a stroke running to the very edge of the bitmap would otherwise be thinned
 * against a wall that isn't there.
 */
export function thin(mask: Uint8Array, w: number, h: number): Uint8Array {
  const img = Uint8Array.from(mask);
  const doomed: number[] = [];

  const pass = (step: 0 | 1): boolean => {
    doomed.length = 0;
    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const i = row + x;
        if (!img[i]) continue;

        // Neighbours clockwise from north, as Zhang and Suen number them.
        const p2 = img[i - w];
        const p3 = img[i - w + 1];
        const p4 = img[i + 1];
        const p5 = img[i + w + 1];
        const p6 = img[i + w];
        const p7 = img[i + w - 1];
        const p8 = img[i - 1];
        const p9 = img[i - w - 1];

        const b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
        if (b < 2 || b > 6) continue;

        // Exactly one 0→1 transition round the ring means removing this pixel
        // cannot disconnect its neighbourhood.
        let a = 0;
        if (!p2 && p3) a++;
        if (!p3 && p4) a++;
        if (!p4 && p5) a++;
        if (!p5 && p6) a++;
        if (!p6 && p7) a++;
        if (!p7 && p8) a++;
        if (!p8 && p9) a++;
        if (!p9 && p2) a++;
        if (a !== 1) continue;

        if (step === 0) {
          if (p2 && p4 && p6) continue;
          if (p4 && p6 && p8) continue;
        } else {
          if (p2 && p4 && p8) continue;
          if (p2 && p6 && p8) continue;
        }
        doomed.push(i);
      }
    }
    for (const i of doomed) img[i] = 0;
    return doomed.length > 0;
  };

  // Each double pass peels one pixel off every edge, so the count is bounded by
  // the half-width of the fattest stroke; the guard is only there for safety.
  for (let i = 0; i < 200; i++) {
    const a = pass(0);
    const b = pass(1);
    if (!a && !b) break;
  }
  return img;
}

/* --------------------------------------------------------------------------
 * Graph extraction
 * ------------------------------------------------------------------------ */

const NEIGHBOURS: Array<[number, number]> = [
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
];

/**
 * Turn a thinned mask into nodes and branches.
 *
 * Junction pixels arrive in clumps — a fork is rarely a single pixel — so adjacent
 * off-chain pixels are merged into one node before any branch is traced. Otherwise
 * the crotch of a Y comes out as three tiny branches joining three separate nodes.
 */
export function traceSkeleton(
  skel: Uint8Array,
  w: number,
  h: number,
  /** Distance in pixels from each pixel to the nearest edge — `distanceInside`. */
  dist: Float64Array,
): Skeleton {
  const n = w * h;
  const degree = new Int8Array(n);
  const live: number[] = [];

  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = row + x;
      if (!skel[i]) continue;
      let d = 0;
      for (const [dx, dy] of NEIGHBOURS) if (skel[i + dx + dy * w]) d++;
      degree[i] = d;
      live.push(i);
    }
  }

  // Cluster every pixel that is not a plain link in a chain.
  const nodeOf = new Int32Array(n).fill(-1);
  const nodes: SkeletonNode[] = [];

  for (const i of live) {
    if (degree[i] === 2 || nodeOf[i] !== -1) continue;
    const id = nodes.length;
    const stack = [i];
    nodeOf[i] = id;
    let sx = 0;
    let sy = 0;
    let count = 0;
    while (stack.length) {
      const p = stack.pop()!;
      sx += p % w;
      sy += Math.floor(p / w);
      count++;
      for (const [dx, dy] of NEIGHBOURS) {
        const q = p + dx + dy * w;
        if (!skel[q] || degree[q] === 2 || nodeOf[q] !== -1) continue;
        nodeOf[q] = id;
        stack.push(q);
      }
    }
    nodes.push({ x: sx / count, y: sy / count, degree: 0 });
  }

  const at = (i: number): SkelPt => ({
    x: i % w,
    y: Math.floor(i / w),
    r: Math.max(0, dist[i]),
  });

  const branches: SkeletonBranch[] = [];
  const walked = new Set<number>();
  const visited = new Uint8Array(n);

  const push = (from: number, to: number, pts: SkelPt[]) => {
    let length = 0;
    for (let k = 1; k < pts.length; k++) {
      length += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y);
    }
    branches.push({ from, to, pts, length });
    nodes[from].degree++;
    nodes[to].degree++;
  };

  for (const start of live) {
    const id = nodeOf[start];
    if (id === -1) continue;

    for (const [dx, dy] of NEIGHBOURS) {
      const first = start + dx + dy * w;
      if (!skel[first] || nodeOf[first] === id) continue;

      const key = start * n + first;
      if (walked.has(key)) continue;
      walked.add(key);

      const pts: SkelPt[] = [at(start), at(first)];
      visited[first] = 1;
      let prev = start;
      let cur = first;

      while (nodeOf[cur] === -1) {
        let next = -1;
        for (const [nx, ny] of NEIGHBOURS) {
          const q = cur + nx + ny * w;
          if (skel[q] && q !== prev) {
            next = q;
            break;
          }
        }
        if (next === -1) break;
        pts.push(at(next));
        visited[next] = 1;
        prev = cur;
        cur = next;
      }

      // The far end will try to walk back down the same chain; block it.
      walked.add(cur * n + prev);
      push(id, nodeOf[cur] === -1 ? id : nodeOf[cur], pts);
    }
  }

  // Anything untouched is a closed ring with no fork on it anywhere — the outside
  // of an O, or a whole zero. It gets a node planted on it so it has somewhere to
  // begin and end.
  for (const start of live) {
    if (visited[start] || nodeOf[start] !== -1) continue;
    const id = nodes.length;
    nodes.push({ x: start % w, y: Math.floor(start / w), degree: 0 });
    nodeOf[start] = id;

    const pts: SkelPt[] = [at(start)];
    visited[start] = 1;
    let prev = -1;
    let cur = start;
    for (;;) {
      let next = -1;
      for (const [nx, ny] of NEIGHBOURS) {
        const q = cur + nx + ny * w;
        if (skel[q] && q !== prev && (q === start || !visited[q])) {
          next = q;
          break;
        }
      }
      if (next === -1 || next === start) break;
      pts.push(at(next));
      visited[next] = 1;
      prev = cur;
      cur = next;
    }
    pts.push(at(start));
    push(id, id, pts);
  }

  // A dot — a full stop, the tittle on an i — thins to a single pixel with no
  // chain to walk. It is still a cut, so it keeps a place in the graph.
  for (const i of live) {
    const id = nodeOf[i];
    if (id === -1 || nodes[id].degree > 0) continue;
    if (branches.some((b) => b.from === id || b.to === id)) continue;
    push(id, id, [at(i)]);
  }

  return { nodes, branches };
}

/* --------------------------------------------------------------------------
 * Pruning
 * ------------------------------------------------------------------------ */

/**
 * Pull apart-but-adjacent junctions together into one.
 *
 * Thinning an inside corner — the crook of an L, the armpit of a T, anywhere two
 * strokes meet at an angle — leaves a tangle a few pixels across rather than a single
 * clean fork: two or three nodes joined by branches two pixels long, sometimes with a
 * one-pixel loop hanging off them. Every one of those stubs is a lattice artefact,
 * but they are indistinguishable from real structure to anything that reasons about
 * angles, and a two-pixel branch has no reliable direction at all.
 *
 * So any branch short enough to be one of these is dissolved and its endpoints become
 * a single node. The test is relative to the local stroke width, because that is the
 * scale the tangle is set by: a fat stroke makes a bigger mess of a corner than a thin
 * one does. A genuine closed ring is left alone however short it is, since an O has to
 * come back to where it started.
 */
export function mergeCloseNodes(skel: Skeleton): Skeleton {
  const parent = skel.nodes.map((_, i) => i);
  const find = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r];
    while (parent[i] !== r) {
      const next = parent[i];
      parent[i] = r;
      i = next;
    }
    return r;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const stubLimit = (b: SkeletonBranch): number => {
    let r = 0;
    for (const p of b.pts) if (p.r > r) r = p.r;
    return Math.max(4, r * 0.6);
  };

  for (const b of skel.branches) {
    if (b.from === b.to) continue;
    if (b.length < stubLimit(b)) union(b.from, b.to);
  }

  const remap = new Map<number, number>();
  const nodes: SkeletonNode[] = [];
  const members = new Map<number, number[]>();
  skel.nodes.forEach((_, i) => {
    const root = find(i);
    members.set(root, [...(members.get(root) ?? []), i]);
  });
  members.forEach((group, root) => {
    const id = nodes.length;
    remap.set(root, id);

    // The merged node sits on whichever of its members is most central, rather than at
    // their average. The average of several points around a curved tangle is not
    // itself on the skeleton — it can fall outside the letter altogether — and every
    // branch end is about to be moved onto this point.
    const cx = group.reduce((s, i) => s + skel.nodes[i].x, 0) / group.length;
    const cy = group.reduce((s, i) => s + skel.nodes[i].y, 0) / group.length;
    const pick = group.reduce((best, i) =>
      Math.hypot(skel.nodes[i].x - cx, skel.nodes[i].y - cy) <
      Math.hypot(skel.nodes[best].x - cx, skel.nodes[best].y - cy)
        ? i
        : best,
    );
    nodes.push({ x: skel.nodes[pick].x, y: skel.nodes[pick].y, degree: 0 });
  });

  const branches: SkeletonBranch[] = [];
  for (const b of skel.branches) {
    const from = remap.get(find(b.from))!;
    const to = remap.get(find(b.to))!;
    // Anything that has collapsed onto itself and is short was the tangle.
    if (from === to && b.length < stubLimit(b) * 2) continue;

    /**
     * Move the branch's ends onto the merged node.
     *
     * Dissolving the tangle moved the junction; the branches that met it still end
     * where they used to, several pixels apart. Left alone, joining two of them into
     * one stroke draws a straight line across that gap — and at an inside corner,
     * which is exactly where these tangles occur, that line cuts the corner and leaves
     * the letter altogether. Snapping both ends onto the node they now share keeps
     * every chain continuous and inside the ink.
     */
    const pts = b.pts.slice();
    pts[0] = { ...pts[0], x: nodes[from].x, y: nodes[from].y };
    pts[pts.length - 1] = { ...pts[pts.length - 1], x: nodes[to].x, y: nodes[to].y };

    branches.push({ ...b, from, to, pts });
    nodes[from].degree++;
    nodes[to].degree++;
  }

  return { nodes, branches };
}

/**
 * Drop the dead-end twigs the caller doesn't believe in. Repeats until the graph
 * settles, because pruning one twig regularly exposes another behind it.
 *
 * The repetition is where the care is needed. A stroke crossing another gets chopped
 * by the crossing into several short branches, and pruning them one at a time from
 * the free end will happily eat the whole stroke: each piece on its own looks like a
 * stub. So a branch is judged on its *reach* — how far the dead end behind it extends
 * in total, including everything already pruned off it — rather than on its own
 * length. Nibbling away at a real stroke then runs out of licence after the first bite
 * or two, while a genuine twig, however finely the tracing chopped it up, still goes.
 *
 * What this deliberately does not do is weld the survivors together. A node left with
 * two branches on it is no longer a fork, but that does not make its two branches one
 * stroke: the bottom corner of an L is exactly this case, and a carver cuts the
 * upright and the foot as two strokes meeting at a mitre. Whether two branches
 * continue each other is a question about their shape, asked later and once.
 */
export function pruneSkeleton(
  skel: Skeleton,
  /** True when a dead end of this branch, reaching `reach` pixels, is not a stroke. */
  isTwig: (branch: SkeletonBranch, reach: number) => boolean,
  rounds = 12,
): Skeleton {
  let branches = skel.branches.slice();
  const nodes = skel.nodes.map((nd) => ({ ...nd }));
  /** How far the dead end already pruned back to each node extended. */
  const carried = new Float64Array(nodes.length);

  const recount = () => {
    for (const nd of nodes) nd.degree = 0;
    for (const b of branches) {
      nodes[b.from].degree++;
      nodes[b.to].degree++;
    }
  };
  recount();

  const chordOf = (b: SkeletonBranch): number => {
    const a = b.pts[0];
    const z = b.pts[b.pts.length - 1];
    return Math.hypot(z.x - a.x, z.y - a.y);
  };

  for (let round = 0; round < rounds; round++) {
    let changed = false;

    const kept: SkeletonBranch[] = [];
    for (const b of branches) {
      if (b.from === b.to) {
        kept.push(b);
        continue;
      }
      const leaf = nodes[b.from].degree === 1 ? b.from : nodes[b.to].degree === 1 ? b.to : -1;
      const other = leaf === b.from ? b.to : b.from;
      // Never prune away the last thing standing.
      if (leaf === -1 || nodes[other].degree <= 1) {
        kept.push(b);
        continue;
      }

      const reach = carried[leaf] + chordOf(b);
      if (isTwig(b, reach)) {
        carried[other] = Math.max(carried[other], reach);
        changed = true;
        continue;
      }
      kept.push(b);
    }
    branches = kept;
    recount();
    if (!changed) break;
  }

  return { nodes, branches };
}
