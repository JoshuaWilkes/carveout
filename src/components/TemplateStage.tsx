import { useEffect, useMemo, useRef, useState } from 'react';
import { buildAllTiles, pageStyle, type PrintSettings } from '../lib/print';
import { downloadBlob, downloadText, slugify } from '../lib/storage';
import { buildGuides } from '../lib/guides';
import {
  markingSchedule,
  scheduleToCsv,
  type BuiltTemplate,
  type TemplateSettings,
} from '../lib/template';
import type { Layout } from '../lib/textLayout';
import { formatLength, type Unit } from '../lib/units';
import type { Rect } from '../lib/geometry';
import MeasureOverlay from './MeasureOverlay';
import { Button, Segmented } from './ui';

const PX_PER_MM = 96 / 25.4;

interface Props {
  built: BuiltTemplate;
  layout: Layout | null;
  textBox: Rect;
  widthMm: number;
  heightMm: number;
  template: TemplateSettings;
  unit: Unit;
  fractional: boolean;
  denom: number;
  print: PrintSettings;
  projectName: string;
}

export default function TemplateStage({
  built,
  layout,
  textBox,
  widthMm,
  heightMm,
  template,
  unit,
  fractional,
  denom,
  print,
  projectName,
}: Props) {
  const [zoom, setZoom] = useState(1);
  const [fit, setFit] = useState(true);
  const [view, setView] = useState<'sheet' | 'pages'>('sheet');
  const [measure, setMeasure] = useState(true);
  const [prepared, setPrepared] = useState(false);
  const [printRequested, setPrintRequested] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const fmt = (mm: number) => formatLength(mm, unit, { fractional, denom });
  const { plan, tiles } = useMemo(() => buildAllTiles(built, print), [built, print]);
  const schedule = useMemo(() => markingSchedule(layout, textBox), [layout, textBox]);
  const guides = useMemo(
    () => buildGuides({ widthMm, heightMm, textBox, layout, settings: template }),
    [widthMm, heightMm, textBox, layout, template],
  );

  /* --- fit-to-pane zoom ---------------------------------------------------- */
  useEffect(() => {
    if (!fit) return;
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const avail = Math.max(160, rect.width - 48);
      setZoom(Math.min(2, avail / (built.totalWidth * PX_PER_MM)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit, built.totalWidth]);

  /* --- printing ------------------------------------------------------------ */
  useEffect(() => {
    if (!printRequested || !prepared) return;
    // Let the tiles paint before handing over to the print dialog.
    const id = window.setTimeout(() => {
      window.print();
      setPrintRequested(false);
    }, 120);
    return () => window.clearTimeout(id);
  }, [printRequested, prepared]);

  const doPrint = () => {
    setPrepared(true);
    setPrintRequested(true);
  };

  const exportSvg = () => {
    downloadText(`${slugify(projectName)}-template.svg`, built.svg, 'image/svg+xml');
  };

  const exportCsv = () => {
    downloadText(
      `${slugify(projectName)}-marking-out.csv`,
      scheduleToCsv(schedule, unit),
      'text/csv',
    );
  };

  const exportPng = async () => {
    const dpi = 300;
    const scale = dpi / 25.4;
    const w = Math.round(built.totalWidth * scale);
    const h = Math.round(built.totalHeight * scale);
    const blob = new Blob([built.svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = () => reject(new Error('Could not rasterise the template.'));
        i.src = url;
      });
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('No 2D canvas available.');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const out = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
      if (out) downloadBlob(`${slugify(projectName)}-template-${dpi}dpi.png`, out);
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const sheetWidth = built.totalWidth * PX_PER_MM * zoom;

  return (
    <div className="template-stage">
      <div className="template-toolbar">
        <Segmented
          value={view}
          onChange={(v) => {
            setView(v);
            if (v === 'pages') setPrepared(true);
          }}
          options={[
            { value: 'sheet', label: 'Whole sheet' },
            { value: 'pages', label: `Printed pages (${plan.rows * plan.cols})` },
          ]}
        />
        <button
          className={measure && view === 'sheet' ? 'chip active' : 'chip'}
          onClick={() => setMeasure((m) => !m)}
          disabled={view !== 'sheet'}
          title="Hover the sheet to measure between lines; click to pin a reading"
        >
          Measure
        </button>
        <div className="spacer" />
        <div className="zoom">
          <button className={fit ? 'chip active' : 'chip'} onClick={() => setFit(true)}>
            Fit
          </button>
          <button
            className={!fit && Math.abs(zoom - 1) < 0.01 ? 'chip active' : 'chip'}
            onClick={() => {
              setFit(false);
              setZoom(1);
            }}
          >
            100%
          </button>
          <input
            type="range"
            min={0.15}
            max={2}
            step={0.05}
            value={zoom}
            onChange={(e) => {
              setFit(false);
              setZoom(Number(e.target.value));
            }}
          />
          <span className="zoom-value">{Math.round(zoom * 100)}%</span>
        </div>
        <Button onClick={exportSvg} title="Vector template, opens in any drawing program">
          SVG
        </Button>
        <Button onClick={exportPng} title="300 dpi raster">
          PNG
        </Button>
        <Button onClick={exportCsv} title="Marking-out measurements as a spreadsheet">
          CSV
        </Button>
        <Button variant="primary" onClick={doPrint}>
          Print at 1:1
        </Button>
      </div>

      {plan.scaled && (
        <div className="warn-bar">
          Printing scaled to {Math.round(plan.scale * 100)}% — the sheet will not measure true.
          Switch scaling back to "Actual size" before working from it.
        </div>
      )}

      <div className="template-scroll" ref={wrapRef}>
        {view === 'sheet' ? (
          <div className="sheet" style={{ width: sheetWidth }}>
            <div dangerouslySetInnerHTML={{ __html: built.svg }} />
            {measure && (
              <MeasureOverlay
                guides={guides}
                originX={built.originX}
                originY={built.originY}
                sheetW={built.totalWidth}
                sheetH={built.totalHeight}
                boardW={widthMm}
                boardH={heightMm}
                scale={PX_PER_MM * zoom}
                fmt={fmt}
              />
            )}
          </div>
        ) : (
          <div className="page-grid" style={{ gridTemplateColumns: `repeat(${plan.cols}, auto)` }}>
            {tiles.map((t, i) => (
              <div
                key={i}
                className="page-thumb"
                style={{ width: plan.pageW * PX_PER_MM * Math.min(zoom, 0.9) }}
                dangerouslySetInnerHTML={{ __html: t }}
              />
            ))}
          </div>
        )}
      </div>

      <div className="schedule">
        <div className="schedule-head">
          <h3>Marking out</h3>
          <p>
            Measured from the top-left corner of the workpiece bounding box. Square off both datum
            edges, mark the baselines first, then set out each line from the left.
          </p>
        </div>
        {schedule.length === 0 ? (
          <p className="muted">No lettering yet.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Line</th>
                <th>From left</th>
                <th>To</th>
                <th>Width</th>
                <th>Cap top</th>
                <th>Baseline</th>
                <th>Ink height</th>
              </tr>
            </thead>
            <tbody>
              {schedule.map((r, i) => (
                <tr key={i}>
                  <td className="line-text">{r.line}</td>
                  <td>{fmt(r.leftFromLeft)}</td>
                  <td>{fmt(r.rightFromLeft)}</td>
                  <td>{fmt(r.width)}</td>
                  <td>{fmt(r.capTopFromTop)}</td>
                  <td>{fmt(r.baselineFromTop)}</td>
                  <td>{fmt(r.height)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {layout && (
          <ul className="schedule-facts">
            <li>
              Capital height <strong>{fmt(layout.capHeightMm)}</strong>
            </li>
            <li>
              Baseline to baseline <strong>{fmt(layout.lineStepMm)}</strong>
            </li>
            <li>
              Text block <strong>{fmt(layout.blockWidth)}</strong> ×{' '}
              <strong>{fmt(layout.blockHeight)}</strong>
            </li>
            <li>
              Text area <strong>{fmt(textBox.w)}</strong> × <strong>{fmt(textBox.h)}</strong>, inset{' '}
              <strong>{fmt(textBox.x)}</strong> from the left and <strong>{fmt(textBox.y)}</strong>{' '}
              from the top
            </li>
          </ul>
        )}
      </div>

      {prepared && (
        <div id="print-root" aria-hidden>
          <style>{pageStyle(plan)}</style>
          {tiles.map((t, i) => (
            <div key={i} className="print-page" dangerouslySetInnerHTML={{ __html: t }} />
          ))}
        </div>
      )}
    </div>
  );
}
