import { useEffect, useRef, useState } from 'react';
import { fontList, getLoadedFont, loadFont, type FontSpec } from '../lib/fonts';

/**
 * Lettering styles, previewed in the user's own words.
 *
 * Each card draws the actual text being carved rather than a canned pangram,
 * because the choice of face is really a choice about how *that* word will sit on
 * *that* board. Fonts load one at a time as the list is opened so the app never
 * pays for 2 MB of typefaces up front.
 */

function samplePreview(canvas: HTMLCanvasElement, spec: FontSpec, sample: string): void {
  const font = getLoadedFont(spec.id);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cssW = canvas.clientWidth || 240;
  const cssH = canvas.clientHeight || 42;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  if (!font) {
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(0, cssH / 2 - 3, cssW * 0.55, 6);
    return;
  }

  const upm = font.unitsPerEm;
  const advance = font.getAdvanceWidth(sample, 100, { kerning: true }) || 1;
  const ascent = font.ascender / upm;
  const descent = -font.descender / upm;

  const padX = 10;
  const byWidth = ((cssW - padX * 2) / advance) * 100;
  const byHeight = (cssH * 0.86) / (ascent + descent);
  const size = Math.max(6, Math.min(byWidth, byHeight));

  const textW = (advance / 100) * size;
  const x = (cssW - textW) / 2;
  const y = cssH / 2 + ((ascent + descent) / 2 - descent) * size;

  ctx.fillStyle = '#f2e4cf';
  font.getPath(sample, x, y, size, { kerning: true }).draw(ctx);
}

interface Props {
  value: string;
  onChange: (id: string) => void;
  sampleText: string;
  onError: (message: string) => void;
}

export default function FontPicker({ value, onChange, sampleText, onError }: Props) {
  const [open, setOpen] = useState(false);
  const [, forceRedraw] = useState(0);
  const canvases = useRef(new Map<string, HTMLCanvasElement>());
  const specs = fontList();
  const current = specs.find((s) => s.id === value) ?? specs[0];

  const sample = (() => {
    const line = sampleText
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l.length > 0);
    if (!line) return 'Handcarved';
    return line.length > 16 ? `${line.slice(0, 16)}` : line;
  })();

  /* Load the visible faces one after another so opening the list never janks. */
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      for (const spec of specs) {
        if (cancelled) return;
        if (spec.custom || getLoadedFont(spec.id)) continue;
        try {
          await loadFont(spec.id);
        } catch (err) {
          onError(err instanceof Error ? err.message : String(err));
          continue;
        }
        if (cancelled) return;
        forceRedraw((n) => n + 1);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /* Redraw every card whenever the sample text or the loaded set changes. */
  useEffect(() => {
    for (const spec of specs) {
      const canvas = canvases.current.get(spec.id);
      if (canvas) samplePreview(canvas, spec, sample);
    }
  });

  return (
    <div className={`font-picker${open ? ' open' : ''}`}>
      <button className="font-current" onClick={() => setOpen((o) => !o)}>
        <span className="font-current-name">
          {current?.name ?? 'Choose a style'}
          {current?.custom && <em> · your file</em>}
        </span>
        <span className="font-current-note">{current?.note}</span>
        <span className="chev" aria-hidden>
          {open ? '▴' : '▾'}
        </span>
      </button>

      {open && (
        <div className="font-list" role="listbox">
          {specs.map((spec) => (
            <button
              key={spec.id}
              role="option"
              aria-selected={spec.id === value}
              className={`font-card${spec.id === value ? ' active' : ''}`}
              onClick={() => {
                onChange(spec.id);
                setOpen(false);
              }}
            >
              <canvas
                className="font-sample"
                ref={(el) => {
                  if (el) canvases.current.set(spec.id, el);
                  else canvases.current.delete(spec.id);
                }}
              />
              <span className="font-meta">
                <strong>{spec.name}</strong>
                <em>{spec.note}</em>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
