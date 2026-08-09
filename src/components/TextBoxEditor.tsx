import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Rect } from '../lib/geometry';
import {
  rectClearance,
  rectFits,
  type Margins,
  type TextBoxSpace,
} from '../lib/textArea';
import { formatLength, type Unit } from '../lib/units';

/**
 * The hand-placed text box: drag to move, eight handles to resize.
 *
 * Everything here works in millimetres on the workpiece, not screen pixels, so the
 * numbers on screen are the numbers that end up on the printed template. Screen space
 * only ever enters through two conversions — the pointer delta coming in, and the
 * snapping threshold, which has to be a fixed number of pixels or it would feel sticky
 * on a small board and slack on a large one.
 *
 * The box is constrained by testing candidate rectangles against the same allowed-space
 * grid the automatic placement searches. When a move is refused it is retried on each
 * axis alone, which is what makes the box slide along an edge rather than stopping dead
 * the moment one direction is blocked.
 */

type Handle = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/** A position the box wants to click into, and the line to draw when it does. */
interface SnapTarget {
  /** Millimetre position on the axis. */
  at: number;
  /** What to show while it is engaged. */
  label: string;
  /** Draw the guide across the whole piece, rather than just beside the box. */
  full?: boolean;
}

interface Props {
  rect: Rect;
  /** Bounding box of the workpiece, in mm. */
  outer: Rect;
  space: TextBoxSpace | null;
  /** The margins in force, so edges can snap to the clearance the user asked for. */
  margins: Margins;
  constrain: boolean;
  unit: Unit;
  /** Millimetres per screen pixel, for pixel-sized snapping and handles. */
  mmPerPx: number;
  onChange: (rect: Rect) => void;
  /** Called once when a gesture ends, so history and autosave see one change. */
  onCommit?: () => void;
}

/** Smallest usable box. Below this the layout engine has nothing to work with. */
const MIN_MM = 8;

/** Snap radius, in screen pixels. Generous enough to feel magnetic, small enough to escape. */
const SNAP_PX = 7;

const round = (v: number, step: number) => Math.round(v / step) * step;

/** Round-number steps worth snapping to, in mm, for each working unit. */
const roundSteps = (unit: Unit): number[] =>
  unit === 'in' ? [25.4, 25.4 / 2, 25.4 / 4] : [100, 50, 10, 5];

export default function TextBoxEditor(props: Props) {
  const { rect, outer, space, constrain, unit, mmPerPx, onChange, onCommit } = props;
  const [handle, setHandle] = useState<Handle | null>(null);
  const [guides, setGuides] = useState<{ x: SnapTarget[]; y: SnapTarget[] }>({ x: [], y: [] });
  const [blocked, setBlocked] = useState(false);

  const drag = useRef<{
    handle: Handle;
    startX: number;
    startY: number;
    from: Rect;
    /** Last rectangle that was allowed, so a refused move has something to fall back to. */
    last: Rect;
  } | null>(null);

  // Read through a ref: the pointer listeners are bound once per gesture and must see
  // the current margins without the binding being torn down mid-drag.
  const marginsRef = useRef(props.margins);
  marginsRef.current = props.margins;
  const marginOf = (side: keyof Margins) => marginsRef.current[side];

  const fmt = useCallback((mm: number) => formatLength(mm, unit), [unit]);

  /* --- snap targets --------------------------------------------------------
   * Built from the piece rather than the box, so they hold still while the box moves.
   */
  const snaps = useMemo(() => {
    const cx = outer.x + outer.w / 2;
    const cy = outer.y + outer.h / 2;
    return {
      centreX: { at: cx, label: 'centred', full: true } as SnapTarget,
      centreY: { at: cy, label: 'centred', full: true } as SnapTarget,
      edges: {
        left: outer.x,
        right: outer.x + outer.w,
        top: outer.y,
        bottom: outer.y + outer.h,
      },
    };
  }, [outer]);

  /**
   * Pull a value onto whichever target is closest, if any is within reach.
   * Targets are tried in the order given, so the meaningful ones win ties over the
   * merely tidy ones — being centred matters more than being on a round number.
   */
  const snapValue = (v: number, targets: SnapTarget[]): { v: number; hit: SnapTarget | null } => {
    const tol = SNAP_PX * mmPerPx;
    let best: SnapTarget | null = null;
    let bestD = tol;
    for (const t of targets) {
      const d = Math.abs(v - t.at);
      if (d < bestD) {
        bestD = d;
        best = t;
      }
    }
    return best ? { v: best.at, hit: best } : { v, hit: null };
  };

  /* --- the gesture --------------------------------------------------------- */
  const begin = (h: Handle) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    try {
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    drag.current = { handle: h, startX: e.clientX, startY: e.clientY, from: rect, last: rect };
    setHandle(h);
  };

  useEffect(() => {
    if (!handle) return;

    const move = (e: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const dxMm = (e.clientX - d.startX) * mmPerPx;
      const dyMm = (e.clientY - d.startY) * mmPerPx;

      // Shift keeps a resize on one axis, matching the modifier every drawing tool uses.
      const lockX = e.shiftKey && (d.handle === 'ne' || d.handle === 'nw' || d.handle === 'se' || d.handle === 'sw');

      let next = apply(d.from, d.handle, dxMm, lockX ? 0 : dyMm);
      const hitX: SnapTarget[] = [];
      const hitY: SnapTarget[] = [];

      /* Snapping is applied to whichever edges the gesture actually moves. */
      const movesLeft = d.handle === 'move' || d.handle.includes('w');
      const movesRight = d.handle === 'move' || d.handle.includes('e');
      const movesTop = d.handle === 'move' || d.handle.includes('n');
      const movesBottom = d.handle === 'move' || d.handle.includes('s');

      if (d.handle === 'move') {
        // Moving snaps the box's centre and its two edges, whichever bites first.
        const cx = next.x + next.w / 2;
        const targetsX: SnapTarget[] = [
          snaps.centreX,
          { at: snaps.edges.left + next.w / 2 + marginOf('left'), label: 'margin' },
          { at: snaps.edges.right - next.w / 2 - marginOf('right'), label: 'margin' },
          ...roundSteps(unit).flatMap((s) => [{ at: round(cx, s), label: 'round' }]),
        ];
        const sx = snapValue(cx, targetsX);
        if (sx.hit) {
          next = { ...next, x: sx.v - next.w / 2 };
          hitX.push({ ...sx.hit, at: sx.v });
        }

        const cy = next.y + next.h / 2;
        const targetsY: SnapTarget[] = [
          snaps.centreY,
          { at: snaps.edges.top + next.h / 2 + marginOf('top'), label: 'margin' },
          { at: snaps.edges.bottom - next.h / 2 - marginOf('bottom'), label: 'margin' },
          ...roundSteps(unit).flatMap((s) => [{ at: round(cy, s), label: 'round' }]),
        ];
        const sy = snapValue(cy, targetsY);
        if (sy.hit) {
          next = { ...next, y: sy.v - next.h / 2 };
          hitY.push({ ...sy.hit, at: sy.v });
        }
      } else {
        // Resizing snaps the edge under the cursor to the piece and to round gaps.
        if (movesLeft) {
          const s = snapValue(next.x, edgeTargets('left', next));
          if (s.hit) {
            next = { ...next, w: next.w + (next.x - s.v), x: s.v };
            hitX.push({ ...s.hit, at: s.v });
          }
        }
        if (movesRight) {
          const r = next.x + next.w;
          const s = snapValue(r, edgeTargets('right', next));
          if (s.hit) {
            next = { ...next, w: s.v - next.x };
            hitX.push({ ...s.hit, at: s.v });
          }
        }
        if (movesTop) {
          const s = snapValue(next.y, edgeTargets('top', next));
          if (s.hit) {
            next = { ...next, h: next.h + (next.y - s.v), y: s.v };
            hitY.push({ ...s.hit, at: s.v });
          }
        }
        if (movesBottom) {
          const b = next.y + next.h;
          const s = snapValue(b, edgeTargets('bottom', next));
          if (s.hit) {
            next = { ...next, h: s.v - next.y };
            hitY.push({ ...s.hit, at: s.v });
          }
        }
      }

      next = clampSize(next);

      /*
       * Hold the box inside the allowed space.
       *
       * Each axis is resolved in turn, and each is allowed to travel as far as it can
       * rather than being taken or refused whole. That combination is what makes the box
       * slide along an edge instead of jamming the moment one direction is blocked, and
       * it keeps a fast flick honest — the pointer can outrun the box by half the piece
       * in one event, and stopping dead at the last good position would leave the box
       * far behind the cursor.
       */
      let refused = false;
      if (constrain && space) {
        const wanted = next;
        let cur = d.last;
        cur = slideTowards(space, cur, { ...cur, x: wanted.x, w: wanted.w });
        cur = slideTowards(space, cur, { ...cur, y: wanted.y, h: wanted.h });
        refused =
          Math.abs(cur.x - wanted.x) > 0.05 ||
          Math.abs(cur.y - wanted.y) > 0.05 ||
          Math.abs(cur.w - wanted.w) > 0.05 ||
          Math.abs(cur.h - wanted.h) > 0.05;
        next = cur;
      }

      d.last = next;
      setBlocked(refused);
      setGuides({ x: hitX, y: hitY });
      onChange(next);
    };

    const end = () => {
      drag.current = null;
      setHandle(null);
      setGuides({ x: [], y: [] });
      setBlocked(false);
      onCommit?.();
    };

    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const d = drag.current;
      if (d) onChange(d.from);
      end();
    };

    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('keydown', key);
    };
    // The closure reads the current props on every event; re-binding per render would
    // restart the gesture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handle, mmPerPx, constrain, space, unit, snaps]);

  /**
   * Snap targets for one edge of the box while it is being resized: the clearance the
   * margins ask for, the position that makes this gap equal to the opposite one, and
   * round numbers in the working unit so the figures on the template mark out cleanly.
   */
  function edgeTargets(side: keyof Margins, r: Rect): SnapTarget[] {
    const e = snaps.edges;
    const steps = roundSteps(unit);
    const gapLeft = r.x - e.left;
    const gapRight = e.right - (r.x + r.w);
    const gapTop = r.y - e.top;
    const gapBottom = e.bottom - (r.y + r.h);

    switch (side) {
      case 'left':
        return [
          { at: e.left + marginOf('left'), label: 'margin' },
          { at: e.left + gapRight, label: 'equal' },
          ...steps.map((s) => ({ at: round(r.x, s), label: 'round' })),
        ];
      case 'right':
        return [
          { at: e.right - marginOf('right'), label: 'margin' },
          { at: e.right - gapLeft, label: 'equal' },
          ...steps.map((s) => ({ at: round(r.x + r.w, s), label: 'round' })),
        ];
      case 'top':
        return [
          { at: e.top + marginOf('top'), label: 'margin' },
          { at: e.top + gapBottom, label: 'equal' },
          ...steps.map((s) => ({ at: round(r.y, s), label: 'round' })),
        ];
      case 'bottom':
        return [
          { at: e.bottom - marginOf('bottom'), label: 'margin' },
          { at: e.bottom - gapTop, label: 'equal' },
          ...steps.map((s) => ({ at: round(r.y + r.h, s), label: 'round' })),
        ];
    }
  }

  function clampSize(r: Rect): Rect {
    const w = Math.max(MIN_MM, r.w);
    const h = Math.max(MIN_MM, r.h);
    return { x: r.x, y: r.y, w, h };
  }

  /* --- readouts ------------------------------------------------------------ */
  const gaps = {
    left: rect.x - outer.x,
    right: outer.x + outer.w - (rect.x + rect.w),
    top: rect.y - outer.y,
    bottom: outer.y + outer.h - (rect.y + rect.h),
  };
  const clearance = space ? rectClearance(space, rect) : null;
  const fits = !space || rectFits(space, rect);

  const hs = Math.max(2.2, 7 * mmPerPx); // handle size in mm
  const stroke = Math.max(0.2, 1.2 * mmPerPx);
  const font = Math.max(2.6, 11 * mmPerPx);

  const HANDLES: Array<{ id: Handle; x: number; y: number; cursor: string }> = [
    { id: 'nw', x: rect.x, y: rect.y, cursor: 'nwse-resize' },
    { id: 'n', x: rect.x + rect.w / 2, y: rect.y, cursor: 'ns-resize' },
    { id: 'ne', x: rect.x + rect.w, y: rect.y, cursor: 'nesw-resize' },
    { id: 'e', x: rect.x + rect.w, y: rect.y + rect.h / 2, cursor: 'ew-resize' },
    { id: 'se', x: rect.x + rect.w, y: rect.y + rect.h, cursor: 'nwse-resize' },
    { id: 's', x: rect.x + rect.w / 2, y: rect.y + rect.h, cursor: 'ns-resize' },
    { id: 'sw', x: rect.x, y: rect.y + rect.h, cursor: 'nesw-resize' },
    { id: 'w', x: rect.x, y: rect.y + rect.h / 2, cursor: 'ew-resize' },
  ];

  const colour = !fits ? 'var(--danger)' : blocked ? 'var(--accent)' : 'var(--blue)';

  /** A gap measurement drawn between the box and one edge of the piece. */
  const gapLabel = (
    key: string,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    value: number,
  ) => {
    if (value <= 0.4) return null;
    return (
      <g key={key} className="tb-gap">
        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={colour} strokeWidth={stroke * 0.7} />
        <text
          x={(x1 + x2) / 2}
          y={(y1 + y2) / 2 - font * 0.25}
          fill={colour}
          stroke="#0d0b09"
          strokeWidth={font * 0.14}
          paintOrder="stroke"
          fontSize={font}
          textAnchor="middle"
        >
          {fmt(value)}
        </text>
      </g>
    );
  };

  return (
    <g className={`tb-editor${handle ? ' active' : ''}`}>
      {/* Guides for whatever snap is engaged, drawn across the whole piece. */}
      {guides.x.map((g, i) => (
        <line
          key={`gx${i}`}
          x1={g.at}
          y1={outer.y}
          x2={g.at}
          y2={outer.y + outer.h}
          stroke="var(--measure)"
          strokeWidth={stroke * 0.8}
          strokeDasharray={`${outer.w / 60} ${outer.w / 90}`}
        />
      ))}
      {guides.y.map((g, i) => (
        <line
          key={`gy${i}`}
          x1={outer.x}
          y1={g.at}
          x2={outer.x + outer.w}
          y2={g.at}
          stroke="var(--measure)"
          strokeWidth={stroke * 0.8}
          strokeDasharray={`${outer.w / 60} ${outer.w / 90}`}
        />
      ))}

      {/* Distances to each edge of the piece, Figma-style. */}
      {gapLabel('gl', outer.x, rect.y + rect.h / 2, rect.x, rect.y + rect.h / 2, gaps.left)}
      {gapLabel(
        'gr',
        rect.x + rect.w,
        rect.y + rect.h / 2,
        outer.x + outer.w,
        rect.y + rect.h / 2,
        gaps.right,
      )}
      {gapLabel('gt', rect.x + rect.w / 2, outer.y, rect.x + rect.w / 2, rect.y, gaps.top)}
      {gapLabel(
        'gb',
        rect.x + rect.w / 2,
        rect.y + rect.h,
        rect.x + rect.w / 2,
        outer.y + outer.h,
        gaps.bottom,
      )}

      {/* The box itself. Its fill is the move target. */}
      <rect
        className="tb-body"
        x={rect.x}
        y={rect.y}
        width={rect.w}
        height={rect.h}
        fill="transparent"
        stroke={colour}
        strokeWidth={stroke * 1.6}
        strokeDasharray={handle ? undefined : `${outer.w / 90} ${outer.w / 140}`}
        onPointerDown={begin('move')}
      />

      {/* Size readout, sat below the box where it will not collide with the first line
          of lettering — falling back to just inside the top edge when the box is close
          enough to the bottom that there is nowhere below to put it. */}
      <text
        x={rect.x + rect.w / 2}
        y={
          rect.y + rect.h + font * 1.25 < outer.y + outer.h
            ? rect.y + rect.h + font * 1.25
            : rect.y + font * 1.15
        }
        fill={colour}
        stroke="#0d0b09"
        strokeWidth={font * 0.14}
        paintOrder="stroke"
        fontSize={font}
        fontWeight={700}
        textAnchor="middle"
        pointerEvents="none"
      >
        {fmt(rect.w)} × {fmt(rect.h)}
        {clearance !== null && fits ? `  ·  clear ${fmt(clearance)}` : ''}
        {!fits ? '  ·  outside the piece' : ''}
      </text>

      {HANDLES.map((h) => (
        <rect
          key={h.id}
          className="tb-handle"
          x={h.x - hs / 2}
          y={h.y - hs / 2}
          width={hs}
          height={hs}
          fill={colour}
          stroke="#0d0b09"
          strokeWidth={stroke * 0.6}
          style={{ cursor: h.cursor }}
          onPointerDown={begin(h.id)}
        />
      ))}
    </g>
  );
}

const lerpRect = (a: Rect, b: Rect, t: number): Rect => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
  w: a.w + (b.w - a.w) * t,
  h: a.h + (b.h - a.h) * t,
});

/**
 * The furthest point along `from`→`to` that still fits, found by bisection.
 *
 * Fourteen halvings resolve to well under a tenth of a millimetre on any real workpiece,
 * and each test is an O(1) lookup in the summed-area table, so this stays comfortably
 * inside a frame even while dragging.
 */
function slideTowards(space: TextBoxSpace, from: Rect, to: Rect): Rect {
  if (rectFits(space, to)) return to;
  if (!rectFits(space, from)) return from;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (rectFits(space, lerpRect(from, to, mid))) lo = mid;
    else hi = mid;
  }
  return lerpRect(from, to, lo);
}

/** Apply a pointer delta to the rectangle for the handle being dragged. */
function apply(from: Rect, handle: Handle, dx: number, dy: number): Rect {
  if (handle === 'move') return { ...from, x: from.x + dx, y: from.y + dy };

  let { x, y, w, h } = from;
  if (handle.includes('w')) {
    x = from.x + dx;
    w = from.w - dx;
  }
  if (handle.includes('e')) {
    w = from.w + dx;
  }
  if (handle.includes('n')) {
    y = from.y + dy;
    h = from.h - dy;
  }
  if (handle.includes('s')) {
    h = from.h + dy;
  }

  // Dragging a side past its opposite flips the box rather than inverting it.
  if (w < 0) {
    x += w;
    w = -w;
  }
  if (h < 0) {
    y += h;
    h = -h;
  }
  return { x, y, w, h };
}
