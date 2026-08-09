import { useMemo, useState } from 'react';
import type { Advice } from '../lib/carving/advice';
import type { LetterPlan } from '../lib/carving/carvePlan';
import {
  CENTRELINE_MEANING,
  GAUGE_RADII_MM,
  METHOD_SENTENCE,
  MISTAKES,
  processFor,
  SAFETY,
  SHARPENING,
  TOOLS,
  type CarveMethod,
  type Stage,
} from '../lib/carving/technique';
import type { Timber } from '../lib/carving/timber';
import LetterPlate, { RELATION_LABEL } from './LetterPlate';
import { Button, Segmented, Toggle } from './ui';

/**
 * The carving guide.
 *
 * Three things in one place, because they answer three different questions a person
 * standing at a bench actually asks: what do I need to know before I start, what is
 * specifically wrong or notable about the piece I have designed, and how exactly do I
 * cut this particular letter.
 */

type View = 'letters' | 'process' | 'reference';

interface Props {
  plans: LetterPlan[];
  advice: Advice[];
  timber: Timber;
  grainDeg: number;
  method: CarveMethod;
  fmt: (mm: number) => string;
  fontName: string;
  projectName: string;
}

const DIFFICULTY_LABEL = ['', 'straightforward', 'straightforward', 'some care', 'awkward', 'leave until last'];

/**
 * Print the guide rather than the template.
 *
 * The template's print path swaps the whole application out for a stack of tiled
 * sheets, which is right for a 1:1 drawing and wrong for pages of prose and diagrams.
 * A class on the body switches the print rules over to the guide, and comes off again
 * whether the print dialogue was used or dismissed.
 */
function printGuide(): void {
  const body = document.body;
  body.classList.add('printing-guide');
  const done = () => {
    body.classList.remove('printing-guide');
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  window.print();
  // Safari never fires afterprint for a cancelled dialogue.
  window.setTimeout(done, 1500);
}

function AdviceList({ advice }: { advice: Advice[] }) {
  if (!advice.length) {
    return (
      <p className="muted">
        Nothing to flag — at this size, in this timber, with this tooling, the geometry all works.
      </p>
    );
  }
  return (
    <ul className="advice-list">
      {advice.map((a, i) => (
        <li key={i} className={`advice ${a.level}`}>
          <strong>{a.title}</strong>
          <p>{a.body}</p>
        </li>
      ))}
    </ul>
  );
}

function StageBlock({ stage }: { stage: Stage }) {
  const [open, setOpen] = useState(true);
  return (
    <section className="guide-stage">
      <button className="guide-stage-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <h3>{stage.title}</h3>
        <p>{stage.summary}</p>
        <span aria-hidden>{open ? '−' : '+'}</span>
      </button>
      {open && (
        <ol className="guide-steps">
          {stage.steps.map((step, i) => (
            <li key={i}>
              <h4>{step.title}</h4>
              <p>{step.body}</p>
              {step.watch && <p className="watch">{step.watch}</p>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/**
 * A printed set of arcs at known radii.
 *
 * Gouges are sold by "sweep", which is a nineteenth-century convention rather than a
 * standard — the same number from two makers cuts two different arcs. So rather than
 * print a lookup table that will be wrong for somebody's tools, the guide gives the
 * radius of every curve in the lettering and this gauge to measure your own gouges
 * against, once. After that the radii mean something exact for the tools you own.
 */
function ArcGauge({ fmt, highlight }: { fmt: (mm: number) => string; highlight: number[] }) {
  // Laid out in real millimetres so the sheet can be printed and used as a gauge.
  const cell = 21;
  const chord = 16;
  const rowHeight = 30;
  const cols = 8;
  const rows = Math.ceil(GAUGE_RADII_MM.length / cols);

  return (
    <div className="arc-gauge">
      <svg
        viewBox={`0 0 ${cols * cell} ${rows * rowHeight}`}
        width={`${cols * cell}mm`}
        height={`${rows * rowHeight}mm`}
        role="img"
        aria-label="Gauge of arcs at known radii"
      >
        {GAUGE_RADII_MM.map((r, i) => {
          const near = highlight.some((h) => Math.abs(h - r) / r < 0.16);
          const col = i % cols;
          const row = Math.floor(i / cols);
          const x = col * cell + cell / 2;
          const baseY = row * rowHeight + rowHeight - 9;
          // Half-chord is capped so a big radius still shows as a shallow arc of a
          // sensible width rather than running off the sheet.
          const half = Math.min(chord / 2, r);
          const rise = r - Math.sqrt(Math.max(0, r * r - half * half));
          return (
            <g key={r} className={near ? 'arc near' : 'arc'}>
              <path
                d={`M ${x - half} ${baseY} A ${r} ${r} 0 0 1 ${x + half} ${baseY}`}
                fill="none"
              />
              <text x={x} y={baseY + 6} textAnchor="middle" fontSize="3.4">
                {fmt(r)}
              </text>
              <title>{`${r} mm radius, ${(2 * rise).toFixed(1)} mm rise`}</title>
            </g>
          );
        })}
      </svg>
      <p className="hint">
        Drawn at true size — print this page at 100% and it measures. Hold each of your gouges
        against the arcs once and write the radius on the handle; after that the radius given for
        every curve in the letter plates tells you which tool to reach for. Sweep numbers are a
        nineteenth-century Sheffield convention rather than a standard, and two makers’ No. 7 do
        not cut the same arc, which is why the guide gives you radii instead.
      </p>
    </div>
  );
}

export default function GuideStage({
  plans,
  advice,
  timber,
  grainDeg,
  method,
  fmt,
  fontName,
}: Props) {
  const [view, setView] = useState<View>('letters');
  const [order, setOrder] = useState<'easy' | 'text'>('easy');
  const [detail, setDetail] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);

  const real = useMemo(() => plans.filter((p) => !p.blank && p.cuts.length), [plans]);

  const shown = useMemo(() => {
    if (order === 'text') return real;
    return real.slice().sort((a, b) => a.difficulty - b.difficulty || a.char.localeCompare(b.char));
  }, [real, order]);

  const radii = useMemo(
    () =>
      real
        .flatMap((p) => p.cuts.map((c) => c.radiusMm))
        .filter((r): r is number => r !== null && Number.isFinite(r)),
    [real],
  );

  const totals = useMemo(() => {
    const cut = real.reduce((sum, p) => sum + p.totalCutLengthMm, 0);
    return {
      cut,
      letters: real.length,
      deepest: real.length ? Math.max(...real.map((p) => p.deepestMm)) : 0,
      narrowest: real.length ? Math.min(...real.map((p) => p.narrowestMm)) : 0,
      widest: real.length ? Math.max(...real.map((p) => p.widestMm)) : 0,
    };
  }, [real]);

  return (
    <div className="guide-stage-root">
      <div className="guide-toolbar">
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { value: 'letters', label: 'Letter by letter' },
            { value: 'process', label: 'How it is done' },
            { value: 'reference', label: 'Tools, timber, mistakes' },
          ]}
        />
        <div className="spacer" />
        {view === 'letters' && (
          <>
            <Segmented
              value={order}
              onChange={setOrder}
              options={[
                { value: 'easy', label: 'Easiest first' },
                { value: 'text', label: 'As typed' },
              ]}
            />
            <Toggle checked={detail} onChange={setDetail} label="Callouts" />
          </>
        )}
        <Button onClick={printGuide}>Print the guide</Button>
      </div>

      <div className="guide-scroll">
        {view === 'letters' && (
          <>
            <section className="guide-summary">
              <div className="guide-facts">
                <div>
                  <em>Trench to cut</em>
                  <strong>{fmt(totals.cut)}</strong>
                </div>
                <div>
                  <em>Distinct letters</em>
                  <strong>{totals.letters}</strong>
                </div>
                <div>
                  <em>Deepest cut</em>
                  <strong>{fmt(totals.deepest)}</strong>
                </div>
                <div>
                  <em>Stroke width</em>
                  <strong>
                    {fmt(totals.narrowest)} – {fmt(totals.widest)}
                  </strong>
                </div>
                <div>
                  <em>Timber</em>
                  <strong>{timber.name}</strong>
                </div>
                <div>
                  <em>Grain</em>
                  <strong>{grainDeg === 0 ? 'along the width' : `${grainDeg}°`}</strong>
                </div>
                <div>
                  <em>Method</em>
                  <strong>{method === 'vtool' ? 'V tool first' : 'Walls from the edges'}</strong>
                </div>
              </div>
              <AdviceList advice={advice} />
            </section>

            <p className="guide-legend">
              <span className="key stem" /> straights &nbsp;
              <span className="key curve" /> curves &nbsp;
              <span className="key serif" /> serifs and terminals &nbsp;
              <span className="key turn" /> change direction here &nbsp;
              <span className="key junction" /> deepest point &nbsp; · &nbsp; numbers give the order
              to cut in, arrows the way to travel
            </p>
            <p className="guide-legend method-note">
              {METHOD_SENTENCE[method]}, so the line down each stroke is {CENTRELINE_MEANING[method]}.
            </p>

            <div className="plate-grid">
              {shown.map((plan) => (
                <figure
                  key={plan.char}
                  className={`plate-card${expanded === plan.char ? ' open' : ''}`}
                  onClick={() => setExpanded((e) => (e === plan.char ? null : plan.char))}
                >
                  <LetterPlate
                    plan={plan}
                    grainDeg={grainDeg}
                    detail={detail}
                    size={expanded === plan.char ? 420 : 210}
                  />
                  <figcaption>
                    <strong>{plan.char}</strong>
                    <span>
                      {plan.cuts.length} cut{plan.cuts.length === 1 ? '' : 's'} ·{' '}
                      {DIFFICULTY_LABEL[Math.round(plan.difficulty)]}
                      {detail && (
                        <>
                          {' · '}
                          {fmt(plan.deepestMm)} deep
                          {plan.tightestRadiusMm !== null &&
                            ` · tightest arc ${fmt(plan.tightestRadiusMm)}`}
                        </>
                      )}
                    </span>
                  </figcaption>

                  {expanded === plan.char && (
                    <ol className="cut-list" onClick={(e) => e.stopPropagation()}>
                      {plan.cuts.map((cut) => (
                        <li key={cut.order}>
                          <h5>
                            <span className="cut-no">{cut.order}</span> {cut.advice}
                          </h5>
                          <p className="cut-figures">
                            {fmt(cut.lengthMm)} long · {fmt(cut.widthMinMm)}–{fmt(cut.widthMaxMm)}{' '}
                            wide · {fmt(cut.depthMm)} deep at its widest
                          </p>
                          {cut.runs.map((run, ri) => (
                            <p key={ri} className={`cut-run ${run.relation}`}>
                              <em>
                                Run {ri + 1} — {fmt(run.lengthMm)}, {RELATION_LABEL[run.relation]} (
                                {Math.round(run.grainDeg)}°)
                              </em>{' '}
                              {run.note}
                            </p>
                          ))}
                        </li>
                      ))}
                    </ol>
                  )}
                </figure>
              ))}
            </div>
            {!shown.length && <p className="muted">Type some text and it will be broken down here.</p>}
          </>
        )}

        {view === 'process' && (
          <div className="guide-prose">
            <p className="guide-intro">
              A V-incised letter in {timber.name.toLowerCase()}, cut by hand with {fontName} as the
              letterform, working {method === 'vtool' ? 'with a parting tool' : 'in from the edges with a chisel'}.
              Work through it in order; the parts that depend on your particular design are on the
              Letter by letter tab. Change the method in the Carving panel and this changes with it.
            </p>
            {processFor(method).map((stage) => (
              <StageBlock key={stage.id} stage={stage} />
            ))}
          </div>
        )}

        {view === 'reference' && (
          <div className="guide-prose">
            <section className="guide-stage">
              <h3>Your timber: {timber.name}</h3>
              <p>{timber.note}</p>
              {timber.caution && <p className="watch">{timber.caution}</p>}
              <p className="cut-figures">
                Janka about {timber.janka} lbf · {timber.grain.replace('-', ' ')} ·{' '}
                {timber.exterior ? 'suits exterior work' : 'indoor work only'} · holds letters down
                to about {fmt(timber.minCapHeightMm)} capitals
              </p>
            </section>

            <section className="guide-stage">
              <h3>Tools</h3>
              <ul className="tool-list">
                {TOOLS.map((tool) => (
                  <li key={tool.name} className={tool.essential ? 'essential' : ''}>
                    <h4>
                      {tool.name}
                      {tool.essential && <span className="tag">core kit</span>}
                    </h4>
                    <p>{tool.use}</p>
                    {tool.sizes && <p className="cut-figures">{tool.sizes}</p>}
                  </li>
                ))}
              </ul>
            </section>

            <section className="guide-stage">
              <h3>Matching a gouge to a curve</h3>
              <ArcGauge fmt={fmt} highlight={radii} />
            </section>

            <section className="guide-stage">
              <h3>Sharpening</h3>
              <ul className="note-list">
                {SHARPENING.map((n) => (
                  <li key={n.title}>
                    <h4>{n.title}</h4>
                    <p>{n.body}</p>
                  </li>
                ))}
              </ul>
            </section>

            <section className="guide-stage">
              <h3>Safety</h3>
              <ul className="note-list">
                {SAFETY.map((n) => (
                  <li key={n.title}>
                    <h4>{n.title}</h4>
                    <p>{n.body}</p>
                  </li>
                ))}
              </ul>
            </section>

            <section className="guide-stage">
              <h3>What goes wrong</h3>
              <ul className="note-list">
                {MISTAKES.map((n) => (
                  <li key={n.title}>
                    <h4>{n.title}</h4>
                    <p>{n.body}</p>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
