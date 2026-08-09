import { useMemo } from 'react';
import type { CutRun, LetterPlan, PlannedCut } from '../lib/carving/carvePlan';

/**
 * One letter, drawn the way a carver needs to see it.
 *
 * A type specimen shows the outline, because that is what gets printed. This shows the
 * things you cannot get from an outline: where each trench runs, what order to cut
 * them in, which way to travel, where along a curve the direction has to change
 * because the stroke has turned through the grain, and where the deep spots are.
 *
 * The outline is still there — faint, underneath — because it is the line you cut to,
 * or cut from. The line down the middle of each stroke is the mitre: the deepest part
 * of the trench, and where the two walls meet. Working in from the edges with a chisel
 * it is a target rather than a path; working with a parting tool it is the first cut.
 * The guide says which reading applies, because the drawing is the same either way.
 */

interface Props {
  plan: LetterPlan;
  /** Direction the grain runs, degrees clockwise from the workpiece's width. */
  grainDeg: number;
  /** Overall drawn size in CSS pixels. */
  size?: number;
  detail?: boolean;
}

const KIND_COLOUR: Record<PlannedCut['kind'], string> = {
  stem: '#e2a33c',
  diagonal: '#e2a33c',
  bar: '#e2a33c',
  curve: '#5aa7ff',
  serif: '#a2968a',
  dot: '#a2968a',
};

const RELATION_LABEL: Record<CutRun['relation'], string> = {
  across: 'across the grain',
  oblique: 'oblique to the grain',
  along: 'with the grain',
};

const polyline = (pts: Array<{ x: number; y: number }>): string =>
  pts.map((p, i) => `${i ? 'L' : 'M'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' ');

/** An arrowhead sitting on the path, pointing the way the tool travels. */
function Arrow({
  run,
  at,
  scale,
  colour,
}: {
  run: CutRun;
  /** Fraction along the run, 0–1. */
  at: number;
  scale: number;
  colour: string;
}) {
  const i = Math.min(run.path.length - 2, Math.max(1, Math.round((run.path.length - 1) * at)));
  const p = run.path[i];
  const q = run.path[i + 1] ?? run.path[i];
  const angle = (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI;
  const s = 3.2 / scale;
  return (
    <polygon
      points={`${s},0 ${-s * 0.6},${s * 0.62} ${-s * 0.6},${-s * 0.62}`}
      fill={colour}
      transform={`translate(${p.x} ${p.y}) rotate(${angle})`}
    />
  );
}

export default function LetterPlate({ plan, grainDeg, size = 260, detail = false }: Props) {
  /**
   * The drawing is squared off around the letter rather than fitted tightly to it, so
   * that a row of plates lines up and an I and a W are drawn to the same scale — which
   * is the whole point of showing them together.
   */
  const pad = Math.max(plan.box.w, plan.box.h) * 0.16 + 4;
  const side = Math.max(plan.box.w, plan.box.h) + pad * 2;
  const offX = (side - plan.box.w) / 2;
  const offY = (side - plan.box.h) / 2;
  /** Millimetres per drawn pixel, for keeping line weights constant on screen. */
  const scale = size / side;

  const grainLines = useMemo(() => {
    const step = side / 13;
    const span = side * 1.5;
    const lines: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    const a = (grainDeg * Math.PI) / 180;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    for (let k = -Math.ceil(span / step); k <= Math.ceil(span / step); k++) {
      const cx = side / 2 - dy * k * step;
      const cy = side / 2 + dx * k * step;
      lines.push({
        x1: cx - dx * span,
        y1: cy - dy * span,
        x2: cx + dx * span,
        y2: cy + dy * span,
      });
    }
    return lines;
  }, [side, grainDeg]);

  if (plan.blank) return null;
  const w = 1 / scale;

  return (
    <svg
      className="letter-plate"
      viewBox={`${-offX} ${-offY} ${side} ${side}`}
      width={size}
      height={size}
      role="img"
      aria-label={`Cutting diagram for the letter ${plan.char}`}
    >
      <g className="plate-grain">
        {grainLines.map((l, i) => (
          <line
            key={i}
            x1={l.x1 - offX}
            y1={l.y1 - offY}
            x2={l.x2 - offX}
            y2={l.y2 - offY}
            strokeWidth={w * 0.7}
          />
        ))}
      </g>

      {/* The letter itself, faint: the line you cut to. */}
      <g transform={plan.outlineTransform}>
        <path d={plan.outlinePath} className="plate-ink" />
      </g>

      {/* Counters, where a tool has to fit. */}
      {detail &&
        plan.counters.map((c, i) => (
          <circle
            key={`c${i}`}
            cx={c.x}
            cy={c.y}
            r={c.radiusMm}
            className="plate-counter"
            strokeWidth={w}
            strokeDasharray={`${w * 3} ${w * 2.5}`}
          />
        ))}

      {/* The trenches. */}
      {plan.cuts.map((cut) => {
        const colour = KIND_COLOUR[cut.kind];
        return (
          <g key={cut.order}>
            <path
              d={polyline(cut.path) + (cut.closed ? ' Z' : '')}
              fill="none"
              stroke={colour}
              strokeWidth={w * 1.6}
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={cut.kind === 'serif' ? 0.6 : 1}
            />
            {cut.runs.map((run, ri) => (
              <g key={ri}>
                <Arrow run={run} at={0.55} scale={scale} colour={colour} />
                {run.lengthMm > plan.box.h * 0.45 && (
                  <Arrow run={run} at={0.2} scale={scale} colour={colour} />
                )}
              </g>
            ))}
            {/* Where the stroke turns through the grain and the cut has to reverse. */}
            {cut.runs.slice(1).map((run, ri) => (
              <g key={`b${ri}`} transform={`translate(${run.path[0].x} ${run.path[0].y})`}>
                <rect
                  x={-w * 2.6}
                  y={-w * 2.6}
                  width={w * 5.2}
                  height={w * 5.2}
                  className="plate-turn"
                  strokeWidth={w}
                  transform="rotate(45)"
                />
              </g>
            ))}
          </g>
        );
      })}

      {/* Junctions: the deepest points, and the fiddliest. */}
      {plan.junctions.map((j, i) => (
        <circle key={`j${i}`} cx={j.x} cy={j.y} r={w * 2.4} className="plate-junction" strokeWidth={w} />
      ))}

      {/* Order badges. */}
      {plan.cuts.map((cut) => {
        const p = cut.path[0];
        if (!p) return null;
        const r = Math.max(3.4 / scale, plan.box.h * 0.055);
        return (
          <g key={`n${cut.order}`} transform={`translate(${p.x} ${p.y})`}>
            <circle r={r} className="plate-badge" strokeWidth={w} />
            <text y={r * 0.36} fontSize={r * 1.15} className="plate-badge-text">
              {cut.order}
            </text>
          </g>
        );
      })}

    </svg>
  );
}

export { RELATION_LABEL };
