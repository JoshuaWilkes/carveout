import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  bbox,
  decimate,
  nearestPointOnPoly,
  polyToPathData,
  rasterisePoly,
  rectToPoly,
  simplify,
  smoothClosed,
  type Poly,
  type Pt,
} from '../lib/geometry';
import { formatLength, type Unit } from '../lib/units';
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
import type { ScaleRef, SelectionSettings } from '../types';

/**
 * The selection stage. Three ways to say "this is the workpiece":
 *
 *  - the magic wand: click it and the outline follows the colour;
 *  - a dragged rectangle, for when a bounding box is all the job needs;
 *  - a freehand lasso, for a piece with a shape worth keeping.
 *
 * A drawn rectangle or lasso does double duty. Taken as an outline it is the answer
 * outright; taken as a refinement fence it tells the detector where to look, which is
 * what rescues a photo where the piece is one object among many on a bench. Seeds and
 * regions both persist, so dragging the tolerance slider re-runs the same selection
 * rather than making the user start again — the difference between dialling a
 * selection in and fighting it.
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
  onRegionChange: (region: Poly | null) => void;
  onOutline: (poly: Poly) => void;
  autoDetectToken: number;
  /** Outline already on the document, shown when this session hasn't traced one. */
  savedPoly: Poly;
  /** Armed from the sidebar: the next drag lays down a reference measurement. */
  measuring: boolean;
  scaleRef: ScaleRef | null;
  /** Millimetres per image pixel, once a reference has a length on it. */
  mmPerPx: number | null;
  unit: Unit;
  onScaleRef: (a: Pt, b: Pt) => void;
}

function buildMask(
  image: LoadedImage,
  seeds: Seed[],
  settings: SelectionSettings,
  limit: Uint8Array | null,
): Uint8Array {
  const { data } = image.data;
  const { width: w, height: h } = image;
  const wand = { tolerance: settings.tolerance, contiguous: settings.contiguous, limit };

  let mask: Uint8Array = new Uint8Array(w * h);
  let started = false;

  for (const seed of seeds) {
    if (seed.mode === 'new') {
      mask = floodSelect(data, w, h, [seed], wand);
      started = true;
      continue;
    }
    const patch = floodSelect(data, w, h, [seed], wand);
    mask = seed.mode === 'add' ? unionMask(mask, patch) : subtractMask(mask, patch);
    started = true;
  }

  if (!started) return mask;
  if (settings.invert) {
    mask = invertMask(mask);
    // Inverting inside a fence must stay inside it, or the selection escapes the
    // region the user drew precisely to keep it out of the clutter.
    if (limit) for (let i = 0; i < mask.length; i++) mask[i] = mask[i] && limit[i] ? 1 : 0;
  }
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
  onRegionChange,
  onOutline,
  autoDetectToken,
  savedPoly,
  measuring,
  scaleRef,
  mmPerPx,
  unit,
  onScaleRef,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [mask, setMask] = useState<Uint8Array | null>(null);
  const [poly, setPoly] = useState<Poly>([]);
  const [busy, setBusy] = useState(false);
  const [display, setDisplay] = useState({ w: 0, h: 0 });
  /** The shape being dragged right now, before it is committed to the document. */
  const [draft, setDraft] = useState<Poly | null>(null);
  const dragRef = useRef<{ start: Pt; points: Poly } | null>(null);
  /** The reference line being dragged right now. */
  const [rule, setRule] = useState<{ a: Pt; b: Pt } | null>(null);
  const ruleRef = useRef<{ a: Pt; b: Pt } | null>(null);
  /**
   * Swallow the click the browser fires after a drag.
   *
   * Checking `measuring` in the click handler is not enough: releasing the pointer
   * commits the reference and clears `measuring`, React flushes that before the
   * trailing click is dispatched, and the click then lands as a magic-wand seed that
   * silently re-runs the selection. Marking the gesture at pointerdown means the
   * lockout covers the whole gesture rather than a state flag that has already moved on.
   */
  const swallowClick = useRef(false);

  const region = settings.region;
  // Measuring takes the pointer off whichever selection tool is active, so a drag can
  // never mean two things at once.
  const drawing = !measuring && settings.tool !== 'wand';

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
    const hasRegion = !!region && region.length > 2;
    if (!auto && !seeds.length && !hasRegion) {
      // Nothing selected in this session. The document may still hold an outline
      // from a saved project, so leave it be rather than clearing it.
      setMask(null);
      setPoly([]);
      return;
    }

    setBusy(true);
    // Yield a frame so the sliders stay responsive while the fill runs.
    const id = window.setTimeout(() => {
      const { width: w, height: h } = image;
      const limit = hasRegion ? rasterisePoly(region!, w, h) : null;

      // The drawn shape is the answer outright. No colour analysis at all — the point of
      // the rectangle tool is that it does exactly what you dragged, every time.
      const verbatim =
        hasRegion && settings.regionMode === 'outline' && !auto && !seeds.length;

      let next: Uint8Array;
      if (verbatim) {
        next = limit!;
      } else if (auto || (hasRegion && !seeds.length)) {
        next = cleanupMask(detectBoard(image.data.data, w, h, settings.tolerance, limit), w, h, {
          feather: settings.feather,
          fillHoles: settings.fillHoles,
          largestOnly: settings.largestOnly,
        });
      } else {
        next = buildMask(image, seeds, settings, limit);
      }

      setMask(next);
      const traced = outlineFromMask(next, w, h, {
        simplifyPx: settings.simplifyPx,
        // A dragged rectangle should stay a rectangle; smoothing would round its corners.
        smoothPasses: verbatim ? 0 : settings.smoothPasses,
      });
      setPoly(traced.poly);
      onOutline(traced.poly);
      setBusy(false);
    }, 0);
    return () => window.clearTimeout(id);
    // onOutline is recreated per render by the parent; including it would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image, seeds, settings, region, autoDetectToken]);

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
    (clientX: number, clientY: number, clamp = false) => {
      const canvas = canvasRef.current;
      if (!canvas || !image) return null;
      const rect = canvas.getBoundingClientRect();
      const x = ((clientX - rect.left) / rect.width) * image.width;
      const y = ((clientY - rect.top) / rect.height) * image.height;
      if (clamp) {
        return {
          x: Math.max(0, Math.min(image.width - 1, x)),
          y: Math.max(0, Math.min(image.height - 1, y)),
        };
      }
      if (x < 0 || y < 0 || x >= image.width || y >= image.height) return null;
      return { x, y };
    },
    [image],
  );

  // Fall back to the outline stored on the document, so reopening a saved project
  // shows the shape it was traced with rather than a blank photo.
  const shownPoly = poly.length > 2 ? poly : savedPoly;

  /**
   * Pull a reference end onto the traced outline when it is dropped near it. The
   * threshold scales with the photo so it feels the same on a phone snap and a 24
   * megapixel shot, and snapping is skipped entirely when there is no outline yet.
   */
  const snap = useCallback(
    (p: Pt): Pt => {
      if (shownPoly.length < 3 || !image) return p;
      const near = nearestPointOnPoly(shownPoly, p);
      const threshold = Math.max(6, image.width / 90);
      return near && near.dist <= threshold ? near.point : p;
    },
    [shownPoly, image],
  );

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (swallowClick.current) {
      swallowClick.current = false;
      return;
    }
    if (drawing || measuring) return;
    const pt = toImageCoords(e.clientX, e.clientY);
    if (!pt) return;
    const mode: Seed['mode'] = e.shiftKey ? 'add' : e.altKey ? 'subtract' : 'new';
    // Flip the source before the state change that reruns the recompute.
    modeRef.current = 'seeds';
    const seed: Seed = { ...pt, mode };
    onSeedsChange(mode === 'new' ? [seed] : [...seeds, seed]);
  };

  /* --- dragging a rectangle, a lasso, or a reference line ------------------ */
  const capture = (e: React.PointerEvent<HTMLCanvasElement>) => {
    try {
      // Keeps the drag alive when the cursor leaves the canvas mid-stroke. Not worth
      // failing the whole gesture over if the browser refuses it.
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const pt = toImageCoords(e.clientX, e.clientY, true);
    if (!pt) return;

    if (measuring) {
      e.preventDefault();
      swallowClick.current = true;
      capture(e);
      const a = snap(pt);
      ruleRef.current = { a, b: a };
      setRule({ a, b: a });
      return;
    }
    if (!drawing) {
      // A plain wand press. Nothing to swallow, and clearing here self-heals the flag
      // if an earlier gesture ended off-canvas and never got its click.
      swallowClick.current = false;
      return;
    }
    e.preventDefault();
    swallowClick.current = true;
    capture(e);
    modeRef.current = 'seeds';
    dragRef.current = { start: pt, points: [pt] };
    setDraft([pt]);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (ruleRef.current) {
      const pt = toImageCoords(e.clientX, e.clientY, true);
      if (!pt) return;
      const next = { a: ruleRef.current.a, b: snap(pt) };
      ruleRef.current = next;
      setRule(next);
      return;
    }

    const drag = dragRef.current;
    if (!drag || !image) return;
    const pt = toImageCoords(e.clientX, e.clientY, true);
    if (!pt) return;

    if (settings.tool === 'rect') {
      drag.points = rectToPoly({
        x: Math.min(drag.start.x, pt.x),
        y: Math.min(drag.start.y, pt.y),
        w: Math.abs(pt.x - drag.start.x),
        h: Math.abs(pt.y - drag.start.y),
      });
    } else {
      // Thin as we go: a lasso over a 12-megapixel photo would otherwise collect a
      // point per mouse event and bog the rasteriser down for no extra fidelity.
      const last = drag.points[drag.points.length - 1];
      const minStep = Math.max(2, image.width / 400);
      if (Math.hypot(pt.x - last.x, pt.y - last.y) < minStep) return;
      drag.points.push(pt);
    }
    setDraft(drag.points.slice());
  };

  const finishDrag = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const release = () => {
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        /* ignore */
      }
    };

    const line = ruleRef.current;
    if (line) {
      ruleRef.current = null;
      setRule(null);
      release();
      // A tap rather than a drag: too short to measure anything meaningful, and
      // committing it would divide by a near-zero pixel length.
      const px = Math.hypot(line.b.x - line.a.x, line.b.y - line.a.y);
      if (image && px >= Math.max(8, image.width / 100)) onScaleRef(line.a, line.b);
      return;
    }

    const drag = dragRef.current;
    if (!drag || !image) return;
    dragRef.current = null;
    setDraft(null);
    release();

    if (settings.tool === 'rect') {
      const b = bbox(drag.points);
      // A stray click rather than a drag: leave whatever was there alone.
      if (drag.points.length < 4 || b.w < 4 || b.h < 4) return;
      onRegionChange(drag.points);
      return;
    }

    if (drag.points.length < 8) return;
    // Close the ring, then give it the same treatment a traced outline gets so a
    // shaky hand doesn't show up as a shaky edge on the printed template.
    const closed = decimate(drag.points, Math.max(2, image.width / 500));
    if (closed.length < 4) return;
    onRegionChange(simplify(smoothClosed(closed, 2), Math.max(1, image.width / 900)));
  };

  const strokeW = image ? Math.max(1.5, image.width / 420) : 2;
  // The line being dragged, else the one already on the document.
  const shownRule = rule ?? scaleRef;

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

  const tip = measuring
    ? 'Drag along something you have measured — the ends snap to the outline'
    : settings.tool === 'rect'
      ? 'Drag a box around the workpiece'
      : settings.tool === 'lasso'
        ? 'Draw around the workpiece and let go to close the loop'
        : shownPoly.length < 3
          ? 'Click the workpiece to select it — or "Detect workpiece" in the sidebar'
          : 'Shift-click adds · Alt-click removes';

  /** What the drawn line measures, once there is a scale to read it against. */
  const ruleLabel = (() => {
    if (!shownRule || mmPerPx === null) return null;
    const px = Math.hypot(shownRule.b.x - shownRule.a.x, shownRule.b.y - shownRule.a.y);
    return formatLength(px * mmPerPx, unit);
  })();

  return (
    <div className="select-stage" ref={wrapRef}>
      <div className="select-canvas-wrap" style={{ width: display.w, height: display.h }}>
        <canvas
          ref={canvasRef}
          className={`select-canvas${drawing || measuring ? ' drawing' : ''}${
            measuring ? ' measuring' : ''
          }`}
          style={{ width: display.w, height: display.h }}
          onClick={handleClick}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
        />
        <svg
          className="select-overlay"
          viewBox={`0 0 ${image.width} ${image.height}`}
          style={{ width: display.w, height: display.h }}
          preserveAspectRatio="none"
        >
          {/* The committed region, drawn behind the outline so the two read apart. */}
          {region && region.length > 2 && settings.regionMode === 'refine' && (
            <path
              d={polyToPathData(region)}
              fill="rgba(120, 190, 255, 0.07)"
              stroke="#78beff"
              strokeWidth={strokeW * 0.8}
              strokeDasharray={`${image.width / 130} ${image.width / 130}`}
              strokeLinejoin="round"
            />
          )}
          {draft && draft.length > 1 && (
            <path
              d={polyToPathData(draft)}
              fill="rgba(255, 181, 69, 0.1)"
              stroke="#ffb545"
              strokeWidth={strokeW}
              strokeLinejoin="round"
            />
          )}
          {shownPoly.length > 2 && (
            <>
              <path
                d={polyToPathData(shownPoly)}
                fill="none"
                stroke="#ffb545"
                strokeWidth={strokeW}
                strokeLinejoin="round"
              />
              <path
                d={polyToPathData(shownPoly)}
                fill="none"
                stroke="#1b1206"
                strokeWidth={Math.max(0.6, image.width / 1100)}
                strokeLinejoin="round"
                strokeDasharray={`${image.width / 90} ${image.width / 90}`}
              />
            </>
          )}
          {/* The reference measurement, drawn on top of everything — it is the one
              thing on this screen that decides what the template will measure. */}
          {shownRule && (
            <g>
              <line
                x1={shownRule.a.x}
                y1={shownRule.a.y}
                x2={shownRule.b.x}
                y2={shownRule.b.y}
                stroke="#0d0b09"
                strokeWidth={strokeW * 2.2}
                strokeLinecap="round"
              />
              <line
                x1={shownRule.a.x}
                y1={shownRule.a.y}
                x2={shownRule.b.x}
                y2={shownRule.b.y}
                stroke="#5ee08a"
                strokeWidth={strokeW}
                strokeLinecap="round"
              />
              {[shownRule.a, shownRule.b].map((p, i) => (
                <circle
                  key={i}
                  cx={p.x}
                  cy={p.y}
                  r={strokeW * 2}
                  fill="#5ee08a"
                  stroke="#0d0b09"
                  strokeWidth={strokeW * 0.5}
                />
              ))}
              {ruleLabel && (
                <text
                  x={(shownRule.a.x + shownRule.b.x) / 2}
                  y={(shownRule.a.y + shownRule.b.y) / 2 - strokeW * 3}
                  fill="#5ee08a"
                  stroke="#0d0b09"
                  strokeWidth={strokeW * 0.9}
                  paintOrder="stroke"
                  fontSize={image.width / 34}
                  fontWeight={700}
                  textAnchor="middle"
                >
                  {ruleLabel}
                </text>
              )}
            </g>
          )}
        </svg>
        {!drawing &&
          seeds.map((s, i) => (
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
        <span className={`badge tip${measuring ? ' measuring' : ''}`}>{tip}</span>
      </div>
    </div>
  );
}
