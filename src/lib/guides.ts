import type { Rect } from './geometry';
import type { TemplateSettings } from './template';
import type { Layout } from './textLayout';

/**
 * The measurable lines of a template.
 *
 * Every horizontal and vertical line the drawing carries — datum edges, centre
 * lines, the text area, baselines, cap lines, the ink extents of each line of
 * lettering — collected as two sorted lists so the sheet can be interrogated with
 * the pointer. The rule the module holds to is that a line is only measurable if
 * it is also drawn: measuring to something invisible would be a number with
 * nothing on the sheet to check it against.
 *
 * Positions are in millimetres from the top-left corner of the workpiece bounding
 * box, which is the same datum the marking-out schedule uses.
 */

export type GuideKind = 'edge' | 'centre' | 'textbox' | 'baseline' | 'capline' | 'ink';

export interface Guide {
  pos: number;
  label: string;
  kind: GuideKind;
}

export interface Guides {
  x: Guide[];
  y: Guide[];
}

export interface GuideInput {
  widthMm: number;
  heightMm: number;
  textBox: Rect;
  layout: Layout | null;
  settings: TemplateSettings;
}

/** Two lines closer than this are the same line as far as the pointer is concerned. */
const MERGE_MM = 0.05;

/** Which label wins when coincident lines are merged. */
const RANK: Record<GuideKind, number> = {
  edge: 0,
  textbox: 1,
  baseline: 2,
  capline: 3,
  ink: 4,
  centre: 5,
};

function tidy(list: Guide[]): Guide[] {
  const sorted = [...list].sort((a, b) => a.pos - b.pos || RANK[a.kind] - RANK[b.kind]);
  const out: Guide[] = [];
  for (const g of sorted) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.pos - g.pos) < MERGE_MM) {
      last.label = `${last.label} · ${g.label}`;
      continue;
    }
    out.push({ ...g });
  }
  return out;
}

const lineName = (i: number, text: string): string => {
  const trimmed = text.trim();
  if (!trimmed) return `line ${i + 1}`;
  const short = trimmed.length > 12 ? `${trimmed.slice(0, 11)}…` : trimmed;
  return `“${short}”`;
};

export function buildGuides({
  widthMm,
  heightMm,
  textBox,
  layout,
  settings,
}: GuideInput): Guides {
  const x: Guide[] = [
    { pos: 0, label: 'left edge', kind: 'edge' },
    { pos: widthMm, label: 'right edge', kind: 'edge' },
  ];
  const y: Guide[] = [
    { pos: 0, label: 'top edge', kind: 'edge' },
    { pos: heightMm, label: 'bottom edge', kind: 'edge' },
  ];

  if (settings.showCentreLines) {
    x.push({ pos: widthMm / 2, label: 'centre', kind: 'centre' });
    y.push({ pos: heightMm / 2, label: 'centre', kind: 'centre' });
  }

  if (settings.showTextBox) {
    x.push(
      { pos: textBox.x, label: 'text area left', kind: 'textbox' },
      { pos: textBox.x + textBox.w, label: 'text area right', kind: 'textbox' },
    );
    y.push(
      { pos: textBox.y, label: 'text area top', kind: 'textbox' },
      { pos: textBox.y + textBox.h, label: 'text area bottom', kind: 'textbox' },
    );
  }

  if (layout) {
    const lines = layout.lines.filter((l) => !l.empty);
    for (const l of lines) {
      const name = lineName(l.index, l.text);
      if (settings.showBaselines) {
        y.push({ pos: textBox.y + l.baseline, label: `${name} baseline`, kind: 'baseline' });
        y.push({ pos: textBox.y + l.capTop, label: `${name} cap top`, kind: 'capline' });
      }
      // The ink extents are visible as the lettering itself, whatever the furniture
      // settings say, so they stay measurable.
      x.push({ pos: textBox.x + l.inkLeft, label: `${name} starts`, kind: 'ink' });
      x.push({ pos: textBox.x + l.inkRight, label: `${name} ends`, kind: 'ink' });
      y.push({ pos: textBox.y + l.inkBottom, label: `${name} ink bottom`, kind: 'ink' });
    }
    if (lines.length) {
      y.push({ pos: textBox.y + layout.blockTop, label: 'lettering top', kind: 'ink' });
      y.push({
        pos: textBox.y + layout.blockTop + layout.blockHeight,
        label: 'lettering bottom',
        kind: 'ink',
      });
    }
  }

  return { x: tidy(x), y: tidy(y) };
}

export interface GuideSpan {
  from: number;
  to: number;
  /** The guide the span is measured from, when the pointer snapped to one. */
  anchor: Guide | null;
  other: Guide;
}

export interface AxisHit {
  /** The line the pointer settled on, if it came within tolerance of one. */
  guide: Guide | null;
  spans: GuideSpan[];
}

/**
 * What the pointer is measuring on one axis.
 *
 * Within `tol` of a line, the line itself is measured — to its neighbour on each
 * side, which is the question being asked when you hover a baseline. Away from
 * every line, the gap the pointer is sitting inside is measured instead, so the
 * sheet still answers "how much room is there here?" without having to find an
 * edge first.
 */
export function hitAxis(guides: Guide[], at: number, tol: number): AxisHit {
  if (guides.length === 0) return { guide: null, spans: [] };

  let best = 0;
  for (let i = 1; i < guides.length; i++) {
    if (Math.abs(guides[i].pos - at) < Math.abs(guides[best].pos - at)) best = i;
  }

  if (Math.abs(guides[best].pos - at) <= tol) {
    const g = guides[best];
    const spans: GuideSpan[] = [];
    if (best > 0) spans.push({ from: guides[best - 1].pos, to: g.pos, anchor: g, other: guides[best - 1] });
    if (best < guides.length - 1) {
      spans.push({ from: g.pos, to: guides[best + 1].pos, anchor: g, other: guides[best + 1] });
    }
    return { guide: g, spans };
  }

  for (let i = 0; i < guides.length - 1; i++) {
    if (at > guides[i].pos && at < guides[i + 1].pos) {
      return {
        guide: null,
        spans: [{ from: guides[i].pos, to: guides[i + 1].pos, anchor: null, other: guides[i + 1] }],
      };
    }
  }

  return { guide: null, spans: [] };
}
