export interface Pt {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Poly = Pt[];

export function bbox(poly: Poly): Rect {
  if (!poly.length) return { x: 0, y: 0, w: 0, h: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of poly) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** Signed area doubled; positive when the ring winds counter-clockwise in a y-up frame. */
export function signedArea2(poly: Poly): number {
  let a = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    a += poly[j].x * poly[i].y - poly[i].x * poly[j].y;
  }
  return a;
}

export const area = (poly: Poly): number => Math.abs(signedArea2(poly)) / 2;

export function perimeter(poly: Poly): number {
  let p = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    p += Math.hypot(poly[i].x - poly[j].x, poly[i].y - poly[j].y);
  }
  return p;
}

export function centroid(poly: Poly): Pt {
  const a2 = signedArea2(poly);
  if (Math.abs(a2) < 1e-9) {
    const b = bbox(poly);
    return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const cross = poly[j].x * poly[i].y - poly[i].x * poly[j].y;
    cx += (poly[j].x + poly[i].x) * cross;
    cy += (poly[j].y + poly[i].y) * cross;
  }
  return { x: cx / (3 * a2), y: cy / (3 * a2) };
}

export function pointInPoly(poly: Poly, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Map a polygon so that its bounding box becomes `target`. */
export function fitPolyToRect(poly: Poly, target: Rect): Poly {
  const b = bbox(poly);
  const sx = b.w > 0 ? target.w / b.w : 1;
  const sy = b.h > 0 ? target.h / b.h : 1;
  return poly.map((p) => ({ x: target.x + (p.x - b.x) * sx, y: target.y + (p.y - b.y) * sy }));
}

/** Ramer–Douglas–Peucker. Removes the staircase left behind by pixel tracing. */
export function simplify(poly: Poly, tolerance: number): Poly {
  if (poly.length < 4 || tolerance <= 0) return poly.slice();
  const keep = new Uint8Array(poly.length);
  keep[0] = 1;
  keep[poly.length - 1] = 1;
  const tol2 = tolerance * tolerance;
  const stack: Array<[number, number]> = [[0, poly.length - 1]];

  while (stack.length) {
    const [first, last] = stack.pop()!;
    if (last - first < 2) continue;
    const ax = poly[first].x;
    const ay = poly[first].y;
    const bx = poly[last].x;
    const by = poly[last].y;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;

    let worst = -1;
    let worstDist = 0;
    for (let i = first + 1; i < last; i++) {
      const px = poly[i].x - ax;
      const py = poly[i].y - ay;
      let d2: number;
      if (len2 === 0) {
        d2 = px * px + py * py;
      } else {
        let t = (px * dx + py * dy) / len2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ox = px - t * dx;
        const oy = py - t * dy;
        d2 = ox * ox + oy * oy;
      }
      if (d2 > worstDist) {
        worstDist = d2;
        worst = i;
      }
    }
    if (worstDist > tol2 && worst > 0) {
      keep[worst] = 1;
      stack.push([first, worst], [worst, last]);
    }
  }

  const out: Poly = [];
  for (let i = 0; i < poly.length; i++) if (keep[i]) out.push(poly[i]);
  return out;
}

/** Chaikin corner cutting on a closed ring — knocks the pixel stairs off a traced edge. */
export function smoothClosed(poly: Poly, iterations = 2): Poly {
  let cur = poly;
  for (let it = 0; it < iterations; it++) {
    if (cur.length < 4) return cur;
    const next: Poly = [];
    for (let i = 0; i < cur.length; i++) {
      const a = cur[i];
      const b = cur[(i + 1) % cur.length];
      next.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
      next.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
    }
    cur = next;
  }
  return cur;
}

/** Drop consecutive points closer together than `minDist`. */
export function decimate(poly: Poly, minDist: number): Poly {
  if (poly.length < 3) return poly.slice();
  const out: Poly = [poly[0]];
  const min2 = minDist * minDist;
  for (let i = 1; i < poly.length; i++) {
    const last = out[out.length - 1];
    const dx = poly[i].x - last.x;
    const dy = poly[i].y - last.y;
    if (dx * dx + dy * dy >= min2) out.push(poly[i]);
  }
  if (out.length > 2) {
    const dx = out[0].x - out[out.length - 1].x;
    const dy = out[0].y - out[out.length - 1].y;
    if (dx * dx + dy * dy < min2) out.pop();
  }
  return out;
}

/**
 * The closest point to `p` anywhere on the polygon's edges, with its distance.
 *
 * Used to snap the ends of a reference measurement onto the traced outline. Measuring
 * "across the board here" wants to land on the edge itself; a few pixels inside or out
 * is a scale error that quietly propagates into every dimension on the template.
 */
export function nearestPointOnPoly(poly: Poly, p: Pt): { point: Pt; dist: number } | null {
  if (poly.length < 2) return null;
  let best: Pt = poly[0];
  let bestD2 = Infinity;

  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const ax = poly[j].x;
    const ay = poly[j].y;
    const dx = poly[i].x - ax;
    const dy = poly[i].y - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((p.x - ax) * dx + (p.y - ay) * dy) / len2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = ax + t * dx;
    const qy = ay + t * dy;
    const d2 = (p.x - qx) * (p.x - qx) + (p.y - qy) * (p.y - qy);
    if (d2 < bestD2) {
      bestD2 = d2;
      best = { x: qx, y: qy };
    }
  }
  return { point: best, dist: Math.sqrt(bestD2) };
}

/** The four corners of a rectangle, clockwise from the top left. */
export function rectToPoly(r: Rect): Poly {
  return [
    { x: r.x, y: r.y },
    { x: r.x + r.w, y: r.y },
    { x: r.x + r.w, y: r.y + r.h },
    { x: r.x, y: r.y + r.h },
  ];
}

/**
 * Scanline-fill a closed polygon into a 0/1 mask of the given raster size.
 *
 * Used to turn a hand-drawn region into something the mask pipeline can work with —
 * either as the selection itself, or as the fence the magic wand is not allowed to
 * escape. Samples at pixel centres with the even-odd rule, which matches
 * `pointInPoly` so the two never disagree about a borderline pixel.
 */
export function rasterisePoly(poly: Poly, w: number, h: number): Uint8Array {
  const mask = new Uint8Array(w * h);
  if (poly.length < 3) return mask;

  const b = bbox(poly);
  const y0 = Math.max(0, Math.floor(b.y));
  const y1 = Math.min(h - 1, Math.ceil(b.y + b.h));
  const xs: number[] = [];

  for (let y = y0; y <= y1; y++) {
    const cy = y + 0.5;
    xs.length = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const yi = poly[i].y;
      const yj = poly[j].y;
      if (yi > cy === yj > cy) continue;
      xs.push(poly[i].x + ((cy - yi) / (yj - yi)) * (poly[j].x - poly[i].x));
    }
    if (xs.length < 2) continue;
    xs.sort((a, c) => a - c);
    const row = y * w;
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil(xs[k] - 0.5));
      const to = Math.min(w - 1, Math.floor(xs[k + 1] - 0.5));
      for (let x = from; x <= to; x++) mask[row + x] = 1;
    }
  }
  return mask;
}

export function polyToPathData(poly: Poly, dp = 3): string {
  if (!poly.length) return '';
  const f = (n: number) => Number(n.toFixed(dp)).toString();
  let d = `M ${f(poly[0].x)} ${f(poly[0].y)}`;
  for (let i = 1; i < poly.length; i++) d += ` L ${f(poly[i].x)} ${f(poly[i].y)}`;
  return `${d} Z`;
}

/* ---------------------------------------------------------------------------
 * Stock board shapes, used when there is no photo to trace.
 * All are generated directly in millimetres with the bbox pinned at (0,0).
 * ------------------------------------------------------------------------- */

export type BoardShape = 'rect' | 'rounded' | 'ellipse' | 'plaque' | 'shield';

export function makeShape(shape: BoardShape, w: number, h: number, radiusMm?: number): Poly {
  const pts: Poly = [];
  const r = Math.max(0, Math.min(radiusMm ?? Math.min(w, h) * 0.12, Math.min(w, h) / 2));
  const arc = (cx: number, cy: number, rad: number, a0: number, a1: number, steps: number) => {
    for (let i = 0; i <= steps; i++) {
      const a = a0 + ((a1 - a0) * i) / steps;
      pts.push({ x: cx + Math.cos(a) * rad, y: cy + Math.sin(a) * rad });
    }
  };

  switch (shape) {
    case 'rect':
      return [
        { x: 0, y: 0 },
        { x: w, y: 0 },
        { x: w, y: h },
        { x: 0, y: h },
      ];

    case 'rounded':
      arc(w - r, r, r, -Math.PI / 2, 0, 12);
      arc(w - r, h - r, r, 0, Math.PI / 2, 12);
      arc(r, h - r, r, Math.PI / 2, Math.PI, 12);
      arc(r, r, r, Math.PI, 1.5 * Math.PI, 12);
      return pts;

    case 'ellipse': {
      const steps = 96;
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        pts.push({ x: w / 2 + (Math.cos(a) * w) / 2, y: h / 2 + (Math.sin(a) * h) / 2 });
      }
      return pts;
    }

    case 'plaque': {
      // Straight sides with a shallow ogee sweep top and bottom.
      const steps = 40;
      const bow = Math.min(h * 0.12, w * 0.08);
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        pts.push({ x: t * w, y: bow * (1 - Math.sin(Math.PI * t)) });
      }
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        pts.push({ x: w - t * w, y: h - bow * (1 - Math.sin(Math.PI * t)) });
      }
      return pts;
    }

    case 'shield': {
      const steps = 32;
      pts.push({ x: 0, y: 0 }, { x: w, y: 0 });
      const shoulder = h * 0.55;
      pts.push({ x: w, y: shoulder });
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        pts.push({
          x: w / 2 + (w / 2) * Math.cos(t * Math.PI) * (1 - t * 0.05),
          y: shoulder + (h - shoulder) * Math.sin((t * Math.PI) / 2) ** 0.85,
        });
      }
      pts.push({ x: 0, y: shoulder });
      return pts;
    }
  }
}
