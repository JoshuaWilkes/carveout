import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { bbox, polyToPathData, type Poly } from '../lib/geometry';
import type { LoadedImage } from '../lib/image';
import {
  cleanupMask,
  detectBoard,
  floodSelect,
  invertMask,
  maskCount,
  subtractMask,
  unionMask,
} from '../lib/magicWand';
import { outlineFromMask } from '../lib/trace';
import type { SelectionSettings } from '../types';

/**
 * The selection stage: click the workpiece (or the background) and the outline
 * follows. Seeds are kept so that dragging the tolerance slider re-runs the same
 * selection rather than making the user click again — which is the difference
 * between dialling a selection in and fighting it.
 */

export interface Seed {
  x: number;
  y: number;
  mode: 'new' | 'add' | 'subtract';
}

interface Props {
  image: LoadedImage | null;
  settings: SelectionSettings;
  seeds: Seed[];
  onSeedsChange: (seeds: Seed[]) => void;
  onOutline: (poly: Poly) => void;
  autoDetectToken: number;
  /** Outline already on the document, shown when this session hasn't traced one. */
  savedPoly: Poly;
}

function buildMask(image: LoadedImage, seeds: Seed[], settings: SelectionSettings): Uint8Array {
  const { data } = image.data;
  const { width: w, height: h } = image;

  let mask: Uint8Array = new Uint8Array(w * h);
  let started = false;

  for (const seed of seeds) {
    if (seed.mode === 'new') {
      mask = floodSelect(data, w, h, [seed], {
        tolerance: settings.tolerance,
        contiguous: settings.contiguous,
      });
      started = true;
      continue;
    }
    const patch = floodSelect(data, w, h, [seed], {
      tolerance: settings.tolerance,
      contiguous: settings.contiguous,
    });
    mask = seed.mode === 'add' ? unionMask(mask, patch) : subtractMask(mask, patch);
    started = true;
  }

  if (!started) return mask;
  if (settings.invert) mask = invertMask(mask);
  return cleanupMask(mask, w, h, {
    feather: settings.feather,
    fillHoles: settings.fillHoles,
    largestOnly: settings.largestOnly,
  });
}

export default function SelectStage({
  image,
  settings,
  seeds,
  onSeedsChange,
  onOutline,
  autoDetectToken,
  savedPoly,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [mask, setMask] = useState<Uint8Array | null>(null);
  const [poly, setPoly] = useState<Poly>([]);
  const [busy, setBusy] = useState(false);
  const [display, setDisplay] = useState({ w: 0, h: 0 });

  /* --- keep the canvas sized to the pane ---------------------------------- */
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || !image) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const pad = 24;
      const availW = Math.max(80, rect.width - pad);
      const availH = Math.max(80, rect.height - pad);
      const scale = Math.min(availW / image.width, availH / image.height);
      setDisplay({ w: image.width * scale, h: image.height * scale });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [image]);

  /*
   * Where the current selection comes from: seeds the user clicked, or the
   * one-click detector. Held in a ref and flipped synchronously by whatever
   * triggers the change, so the single recompute below can never race a second
   * effect that undoes it.
   */
  const modeRef = useRef<'seeds' | 'auto'>('seeds');
  const lastToken = useRef(autoDetectToken);
  if (autoDetectToken !== lastToken.current) {
    lastToken.current = autoDetectToken;
    modeRef.current = 'auto';
  }

  /* --- recompute whenever the inputs or the settings change ---------------- */
  useEffect(() => {
    if (!image) {
      setMask(null);
      setPoly([]);
      return;
    }
    const auto = modeRef.current === 'auto';
    if (!auto && !seeds.length) {
      // Nothing selected in this session. The document may still hold an outline
      // from a saved project, so leave it be rather than clearing it.
      setMask(null);
      setPoly([]);
      return;
    }

    setBusy(true);
    // Yield a frame so the sliders stay responsive while the fill runs.
    const id = window.setTimeout(() => {
      const next = auto
        ? cleanupMask(
            detectBoard(image.data.data, image.width, image.height, settings.tolerance),
            image.width,
            image.height,
            {
              feather: settings.feather,
              fillHoles: settings.fillHoles,
              largestOnly: settings.largestOnly,
            },
          )
        : buildMask(image, seeds, settings);

      setMask(next);
      const traced = outlineFromMask(next, image.width, image.height, {
        simplifyPx: settings.simplifyPx,
        smoothPasses: settings.smoothPasses,
      });
      setPoly(traced.poly);
      onOutline(traced.poly);
      setBusy(false);
    }, 0);
    return () => window.clearTimeout(id);
    // onOutline is recreated per render by the parent; including it would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image, seeds, settings, autoDetectToken]);

  /* --- paint the photo with the selection tinted over it ------------------- */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !image) return;
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.putImageData(image.data, 0, 0);
    if (!mask) return;

    const overlay = ctx.getImageData(0, 0, image.width, image.height);
    const px = overlay.data;
    for (let i = 0; i < mask.length; i++) {
      const o = i * 4;
      if (mask[i]) continue;
      // Everything outside the selection is knocked back so the shape reads clearly.
      px[o] = px[o] * 0.32 + 12;
      px[o + 1] = px[o + 1] * 0.32 + 16;
      px[o + 2] = px[o + 2] * 0.32 + 24;
    }
    ctx.putImageData(overlay, 0, 0);
  }, [image, mask]);

  const toImageCoords = useCallback(
    (clientX: number, clientY: number) => {
      const canvas = canvasRef.current;
      if (!canvas || !image) return null;
      const rect = canvas.getBoundingClientRect();
      const x = ((clientX - rect.left) / rect.width) * image.width;
      const y = ((clientY - rect.top) / rect.height) * image.height;
      if (x < 0 || y < 0 || x >= image.width || y >= image.height) return null;
      return { x, y };
    },
    [image],
  );

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const pt = toImageCoords(e.clientX, e.clientY);
    if (!pt) return;
    const mode: Seed['mode'] = e.shiftKey ? 'add' : e.altKey ? 'subtract' : 'new';
    // Flip the source before the state change that reruns the recompute.
    modeRef.current = 'seeds';
    const seed: Seed = { ...pt, mode };
    onSeedsChange(mode === 'new' ? [seed] : [...seeds, seed]);
  };

  // Fall back to the outline stored on the document, so reopening a saved project
  // shows the shape it was traced with rather than a blank photo.
  const shownPoly = poly.length > 2 ? poly : savedPoly;

  const stats = useMemo(() => {
    if (!image || (!mask && shownPoly.length < 3)) return null;
    const b = shownPoly.length ? bbox(shownPoly) : null;
    return {
      pct: mask ? (maskCount(mask) / (image.width * image.height)) * 100 : null,
      points: shownPoly.length,
      aspect: b && b.h > 0 ? b.w / b.h : null,
    };
  }, [mask, image, shownPoly]);

  if (!image) {
    return (
      <div className="stage-empty">
        <div className="empty-card">
          <h2>No photo loaded</h2>
          <p>
            Upload a photo of the workpiece to trace its real outline, or carry on with one of
            the stock board shapes — everything downstream works either way.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="select-stage" ref={wrapRef}>
      <div className="select-canvas-wrap" style={{ width: display.w, height: display.h }}>
        <canvas
          ref={canvasRef}
          className="select-canvas"
          style={{ width: display.w, height: display.h }}
          onClick={handleClick}
        />
        {shownPoly.length > 2 && (
          <svg
            className="select-overlay"
            viewBox={`0 0 ${image.width} ${image.height}`}
            style={{ width: display.w, height: display.h }}
            preserveAspectRatio="none"
          >
            <path
              d={polyToPathData(shownPoly)}
              fill="none"
              stroke="#ffb545"
              strokeWidth={Math.max(1.5, image.width / 420)}
              strokeLinejoin="round"
            />
            <path
              d={polyToPathData(shownPoly)}
              fill="none"
              stroke="#1b1206"
              strokeWidth={Math.max(0.6, image.width / 1100)}
              strokeDasharray={`${image.width / 90} ${image.width / 90}`}
              strokeLinejoin="round"
            />
          </svg>
        )}
        {seeds.map((s, i) => (
          <span
            key={i}
            className={`seed seed-${s.mode}`}
            style={{
              left: (s.x / image.width) * display.w,
              top: (s.y / image.height) * display.h,
            }}
          />
        ))}
      </div>

      <div className="select-hud">
        {busy && <span className="badge busy">Working…</span>}
        {stats && (
          <>
            {stats.pct !== null && (
              <span className="badge">{stats.pct.toFixed(1)}% of frame</span>
            )}
            <span className="badge">{stats.points} outline points</span>
            {stats.aspect && <span className="badge">aspect {stats.aspect.toFixed(3)} : 1</span>}
          </>
        )}
        {shownPoly.length < 3 ? (
          <span className="badge tip">
            Click the workpiece to select it — or "Detect workpiece" in the sidebar
          </span>
        ) : (
          <span className="badge tip">Shift-click adds · Alt-click removes</span>
        )}
      </div>
    </div>
  );
}
