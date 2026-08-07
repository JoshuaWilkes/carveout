/**
 * Exact bounding box of a glyph outline.
 *
 * opentype.js ships its own `getBoundingBox`, but it cannot be relied on here. Its
 * curve solver tests for a degenerate segment with `a === 0` — an exact
 * floating-point comparison. Converting a TrueType quadratic to a cubic multiplies
 * integer font coordinates by 2/3, so `a` for a straight-ish segment lands on a
 * tiny non-zero value instead of exactly zero; the solver then takes the quadratic
 * branch, where one root is ~0 and the other is enormous, and the genuine extremum
 * is silently dropped. Because that float error scales with the coordinates, the
 * same glyph reports different bounds at different sizes and page positions.
 *
 * Unifraktur Maguntia's capital G is a real example: its outline reaches 1.4 font
 * units lower than the library reports, which is a third of a millimetre on a
 * 300 mm sign. Small, but this app's entire claim is that the printed numbers
 * describe the drawing, so the bounds it marks out from have to be the real ones.
 *
 * The fix is a relative epsilon and a direct solve of the derivative.
 */

export interface PathCommandLike {
  type: string;
  x?: number;
  y?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
}

export interface Bounds {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const quadAt = (p0: number, p1: number, p2: number, t: number): number => {
  const u = 1 - t;
  return u * u * p0 + 2 * u * t * p1 + t * t * p2;
};

const cubicAt = (p0: number, p1: number, p2: number, p3: number, t: number): number => {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
};

/**
 * Bounds of a path's commands, optionally translated. Translating after the solve
 * rather than before keeps large page offsets from swamping small curve extrema.
 * Returns null for a path with no drawable commands (a space, for instance).
 */
export function commandBounds(
  commands: ReadonlyArray<PathCommandLike>,
  dx = 0,
  dy = 0,
): Bounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let px = 0;
  let py = 0;

  const hitX = (x: number) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
  };
  const hitY = (y: number) => {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  const hit = (x: number, y: number) => {
    hitX(x);
    hitY(y);
  };

  for (const c of commands) {
    switch (c.type) {
      case 'M':
      case 'L':
        px = c.x ?? 0;
        py = c.y ?? 0;
        hit(px, py);
        break;

      case 'Q': {
        const ex = c.x ?? 0;
        const ey = c.y ?? 0;
        hit(ex, ey);
        for (let axis = 0; axis < 2; axis++) {
          const p0 = axis ? py : px;
          const p1 = axis ? (c.y1 ?? 0) : (c.x1 ?? 0);
          const p2 = axis ? ey : ex;
          const denom = p0 - 2 * p1 + p2;
          const scale = Math.abs(p0) + Math.abs(p1) + Math.abs(p2) + 1;
          if (Math.abs(denom) <= 1e-9 * scale) continue; // straight segment
          const t = (p0 - p1) / denom;
          if (t <= 0 || t >= 1) continue;
          const v = quadAt(p0, p1, p2, t);
          if (axis) hitY(v);
          else hitX(v);
        }
        px = ex;
        py = ey;
        break;
      }

      case 'C': {
        const ex = c.x ?? 0;
        const ey = c.y ?? 0;
        hit(ex, ey);
        for (let axis = 0; axis < 2; axis++) {
          const p0 = axis ? py : px;
          const p1 = axis ? (c.y1 ?? 0) : (c.x1 ?? 0);
          const p2 = axis ? (c.y2 ?? 0) : (c.x2 ?? 0);
          const p3 = axis ? ey : ex;
          // The derivative of a cubic Bézier is the quadratic a·t² + b·t + k.
          const a = 3 * (-p0 + 3 * p1 - 3 * p2 + p3);
          const b = 6 * (p0 - 2 * p1 + p2);
          const k = 3 * (p1 - p0);
          const scale = Math.abs(p0) + Math.abs(p1) + Math.abs(p2) + Math.abs(p3) + 1;

          const consider = (t: number) => {
            if (t <= 0 || t >= 1) return;
            const v = cubicAt(p0, p1, p2, p3, t);
            if (axis) hitY(v);
            else hitX(v);
          };

          if (Math.abs(a) <= 1e-9 * scale) {
            if (Math.abs(b) > 1e-9 * scale) consider(-k / b);
          } else {
            const disc = b * b - 4 * a * k;
            if (disc >= 0) {
              const s = Math.sqrt(disc);
              consider((-b + s) / (2 * a));
              consider((-b - s) / (2 * a));
            }
          }
        }
        px = ex;
        py = ey;
        break;
      }

      default:
        break; // Z closes the contour without moving the pen anywhere new.
    }
  }

  if (!Number.isFinite(minX)) return null;
  return { x1: minX + dx, y1: minY + dy, x2: maxX + dx, y2: maxY + dy };
}
