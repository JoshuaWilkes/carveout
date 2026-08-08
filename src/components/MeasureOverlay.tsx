import { useCallback, useEffect, useRef, useState } from 'react';
import { hitAxis, type AxisHit, type GuideSpan, type Guides } from '../lib/guides';

/**
 * Hover measurement over the finished sheet.
 *
 * Move the pointer near any line on the drawing and it is measured to its
 * neighbour on each side; away from every line, the gap the pointer sits inside is
 * measured instead. Both axes answer at once, so a glance gives the horizontal and
 * vertical position of whatever is under the cursor without reaching for the
 * schedule. Click to pin the reading, so it can be read, copied or pointed at
 * without the pointer having to stay still.
 *
 * The overlay draws in the sheet's own millimetre coordinates, which is why every
 * number here is the number that will be printed — nothing is converted twice.
 */

/** How close, in screen pixels, the pointer must come to snap onto a line. */
const HIT_PX = 7;
const TICK_PX = 4.5;
const LABEL_PX = 11;
const GAP_PX = 7;
/** Below this, a span has no room for its own label and is left to the readout. */
const MIN_LABEL_PX = 26;

interface Props {
  guides: Guides;
  /** Workpiece origin within the sheet, in mm. */
  originX: number;
  originY: number;
  sheetW: number;
  sheetH: number;
  boardW: number;
  boardH: number;
  /** Screen pixels per millimetre, so hit tolerance and text stay constant on screen. */
  scale: number;
  fmt: (mm: number) => string;
}

interface At {
  x: number;
  y: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export default function MeasureOverlay({
  guides,
  originX,
  originY,
  sheetW,
  sheetH,
  boardW,
  boardH,
  scale,
  fmt,
}: Props) {
  const [at, setAt] = useState<At | null>(null);
  const [pinned, setPinned] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (!pinned) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinned(false);
        setAt(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pinned]);

  const locate = useCallback(
    (clientX: number, clientY: number): At | null => {
      const el = svgRef.current;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return null;
      return {
        x: ((clientX - r.left) / r.width) * sheetW - originX,
        y: ((clientY - r.top) / r.height) * sheetH - originY,
      };
    },
    [sheetW, sheetH, originX, originY],
  );

  const handleMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (pinned) return;
    setAt(locate(e.clientX, e.clientY));
  };

  const handleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (pinned) {
      setPinned(false);
      setAt(locate(e.clientX, e.clientY));
      return;
    }
    const p = locate(e.clientX, e.clientY);
    if (!p) return;
    setAt(p);
    setPinned(true);
  };

  const u = 1 / Math.max(scale, 0.0001); // millimetres per screen pixel
  const tol = HIT_PX * u;

  const hx: AxisHit = at ? hitAxis(guides.x, at.x, tol) : { guide: null, spans: [] };
  const hy: AxisHit = at ? hitAxis(guides.y, at.y, tol) : { guide: null, spans: [] };

  const font = LABEL_PX * u;
  const tick = TICK_PX * u;
  const gap = GAP_PX * u;

  /** A dimension between two lines, with end ticks and the measurement alongside. */
  const dim = (span: GuideSpan, axis: 'x' | 'y', cross: number, key: string) => {
    const len = Math.abs(span.to - span.from);
    const mid = (span.from + span.to) / 2;
    const wide = len * scale >= MIN_LABEL_PX;
    const a = axis === 'x' ? { x: span.from, y: cross } : { x: cross, y: span.from };
    const b = axis === 'x' ? { x: span.to, y: cross } : { x: cross, y: span.to };
    return (
      <g key={key} className="mo-dim">
        <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="mo-arrow" vectorEffect="non-scaling-stroke" />
        {axis === 'x' ? (
          <>
            <line x1={a.x} y1={cross - tick} x2={a.x} y2={cross + tick} className="mo-tick" vectorEffect="non-scaling-stroke" />
            <line x1={b.x} y1={cross - tick} x2={b.x} y2={cross + tick} className="mo-tick" vectorEffect="non-scaling-stroke" />
          </>
        ) : (
          <>
            <line x1={cross - tick} y1={a.y} x2={cross + tick} y2={a.y} className="mo-tick" vectorEffect="non-scaling-stroke" />
            <line x1={cross - tick} y1={b.y} x2={cross + tick} y2={b.y} className="mo-tick" vectorEffect="non-scaling-stroke" />
          </>
        )}
        {wide &&
          (axis === 'x'
            ? chip(mid, cross - gap, fmt(len), 'middle', 'bottom')
            : chip(cross - gap, mid, fmt(len), 'end', 'middle'))}
      </g>
    );
  };

  /** Text on an opaque plate, so a measurement never has to be read through the drawing. */
  const chip = (
    x: number,
    y: number,
    text: string,
    anchor: 'start' | 'middle' | 'end',
    vert: 'middle' | 'bottom',
    variant: 'dim' | 'name' = 'dim',
  ) => {
    const w = (text.length * 0.62 + 0.9) * font;
    const h = font * 1.7;
    const rx = anchor === 'middle' ? x - w / 2 : anchor === 'end' ? x - w : x;
    const ry = vert === 'middle' ? y - h / 2 : y - h;
    const cx = clamp(rx, -originX + u, sheetW - originX - w - u);
    const cy = clamp(ry, -originY + u, sheetH - originY - h - u);
    return (
      <g className={variant === 'name' ? 'mo-chip name' : 'mo-chip'}>
        <rect x={cx} y={cy} width={w} height={h} rx={h * 0.28} />
        <text x={cx + w / 2} y={cy + h * 0.5} fontSize={font} textAnchor="middle" dominantBaseline="central">
          {text}
        </text>
      </g>
    );
  };

  const extension = (pos: number, axis: 'x' | 'y', key: string, strong: boolean) => (
    <line
      key={key}
      x1={axis === 'x' ? pos : 0}
      y1={axis === 'x' ? 0 : pos}
      x2={axis === 'x' ? pos : boardW}
      y2={axis === 'x' ? boardH : pos}
      className={strong ? 'mo-guide strong' : 'mo-guide'}
      vectorEffect="non-scaling-stroke"
    />
  );

  const rowY = at ? clamp(at.y, 0, boardH) : 0;
  const colX = at ? clamp(at.x, 0, boardW) : 0;

  const names: string[] = [];
  if (hx.guide) names.push(hx.guide.label);
  if (hy.guide) names.push(hy.guide.label);

  const ends = (h: AxisHit): number[] => {
    const set = new Set<number>();
    for (const s of h.spans) {
      set.add(s.from);
      set.add(s.to);
    }
    return [...set];
  };

  const showing = at !== null && (hx.spans.length > 0 || hy.spans.length > 0);

  return (
    <svg
      ref={svgRef}
      className={pinned ? 'measure-overlay pinned' : 'measure-overlay'}
      viewBox={`0 0 ${sheetW} ${sheetH}`}
      preserveAspectRatio="none"
      onPointerMove={handleMove}
      onPointerLeave={() => {
        if (!pinned) setAt(null);
      }}
      onClick={handleClick}
    >
      <g transform={`translate(${originX} ${originY})`}>
        {showing && (
          <>
            {ends(hx).map((p, i) => extension(p, 'x', `xe${i}`, hx.guide != null && p === hx.guide.pos))}
            {ends(hy).map((p, i) => extension(p, 'y', `ye${i}`, hy.guide != null && p === hy.guide.pos))}
            {hx.spans.map((s, i) => dim(s, 'x', rowY, `xd${i}`))}
            {hy.spans.map((s, i) => dim(s, 'y', colX, `yd${i}`))}
            {names.length > 0 && chip(colX + gap * 1.8, rowY + gap * 3.4, names.join('  ·  '), 'start', 'middle', 'name')}
          </>
        )}
      </g>
    </svg>
  );
}
