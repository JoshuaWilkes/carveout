import { useEffect, useMemo, useRef, useState } from 'react';
import type { Font } from 'opentype.js';
import {
  buildSurface,
  generateWoodAlbedo,
  shadeSurface,
  type CarveParams,
  type LightParams,
  type Surface,
  type WoodOptions,
} from '../lib/carveSurface';
import { bbox, polyToPathData, type Poly, type Rect } from '../lib/geometry';
import { rasteriseCoverage, resampleAlbedo, type LoadedImage } from '../lib/image';
import type { Margins, TextBoxSpace } from '../lib/textArea';
import { drawLayout, type Layout } from '../lib/textLayout';
import type { Unit } from '../lib/units';
import TextBoxEditor from './TextBoxEditor';

/**
 * The carving preview.
 *
 * Two costs, kept apart on purpose. Building the surface (distance field, depth,
 * normals) is the expensive one and only reruns when the lettering or the tooling
 * changes. Shading is a single cheap pass over the pixels, so the light can be
 * dragged around at frame rate — which is the whole point of having one.
 */

const hexToRgb = (hex: string): [number, number, number] => {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex.trim());
  if (!m) return [180, 140, 96];
  return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
};

interface Props {
  boardPoly: Poly;
  widthMm: number;
  heightMm: number;
  layout: Layout | null;
  font: Font | null;
  textBox: Rect;
  carve: CarveParams;
  light: LightParams;
  onLightChange: (light: LightParams) => void;
  animate: boolean;
  animateSpeed: number;
  image: LoadedImage | null;
  usePhoto: boolean;
  tracedPoly: Poly;
  woodColour: string;
  letterColour: string;
  letterOpacity: number;
  wood: WoodOptions;
  showTextBox: boolean;
  /** Turn the text box into a draggable, resizable one. */
  editBox: boolean;
  textBoxSpace: TextBoxSpace | null;
  margins: Margins;
  constrainTextBox: boolean;
  unit: Unit;
  onTextBoxChange?: (rect: Rect) => void;
  onTextBoxCommit?: () => void;
  onCanvasReady?: (canvas: HTMLCanvasElement) => void;
}

/** Pixel budget for the surface. Enough detail to read the tool marks, cheap enough to shade live. */
const MAX_PIXELS = 900_000;

export default function PreviewStage(props: Props) {
  const {
    boardPoly,
    widthMm,
    heightMm,
    layout,
    font,
    carve,
    light,
    onLightChange,
    animate,
    animateSpeed,
    image,
    usePhoto,
    tracedPoly,
    woodColour,
    letterColour,
    letterOpacity,
    wood,
    showTextBox,
    textBox,
    editBox,
    textBoxSpace,
    margins,
    constrainTextBox,
    unit,
    onTextBoxChange,
    onTextBoxCommit,
  } = props;

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<Surface | null>(null);
  const albedoRef = useRef<Uint8ClampedArray | null>(null);
  const imageDataRef = useRef<ImageData | null>(null);
  const [display, setDisplay] = useState({ w: 640, h: 320 });
  const [dragging, setDragging] = useState(false);
  const [buildMs, setBuildMs] = useState(0);

  /* Hand the canvas up so the project list can take a thumbnail from it. */
  const onCanvasReady = props.onCanvasReady;
  useEffect(() => {
    if (canvasRef.current) onCanvasReady?.(canvasRef.current);
  }, [onCanvasReady]);

  /* --- fit the preview to the pane ---------------------------------------- */
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const availW = Math.max(120, rect.width - 48);
      const availH = Math.max(120, rect.height - 48);
      const aspect = widthMm / Math.max(1, heightMm);
      let w = availW;
      let h = w / aspect;
      if (h > availH) {
        h = availH;
        w = h * aspect;
      }
      setDisplay({ w: Math.round(w), h: Math.round(h) });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [widthMm, heightMm]);

  /* --- resolution of the surface itself ----------------------------------- */
  const geometry = useMemo(() => {
    const aspect = widthMm / Math.max(1, heightMm);
    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
    let w = Math.round(display.w * dpr);
    let h = Math.round(w / aspect);
    if (w * h > MAX_PIXELS) {
      const k = Math.sqrt(MAX_PIXELS / (w * h));
      w = Math.max(64, Math.round(w * k));
      h = Math.max(32, Math.round(h * k));
    }
    return { w: Math.max(64, w), h: Math.max(32, h), pxPerMm: Math.max(0.2, w / widthMm) };
  }, [display.w, widthMm, heightMm]);

  /* --- build the height field --------------------------------------------- */
  const surfaceKey = useMemo(
    () =>
      JSON.stringify({
        g: geometry,
        c: carve,
        w: widthMm,
        h: heightMm,
        poly: boardPoly.length,
        p0: boardPoly[0] ?? null,
        pMid: boardPoly[Math.floor(boardPoly.length / 2)] ?? null,
        lay: layout
          ? {
              s: layout.fontSize,
              n: layout.lines.length,
              t: layout.lines.map((l) => `${l.text}|${l.baseline.toFixed(2)}|${l.inkLeft.toFixed(2)}`),
              b: layout.box,
            }
          : null,
        f: font ? font.names.fullName?.en ?? 'font' : null,
      }),
    [geometry, carve, widthMm, heightMm, boardPoly, layout, font],
  );

  useEffect(() => {
    const { w, h, pxPerMm } = geometry;
    const started = performance.now();

    const boardAlpha = rasteriseCoverage(w, h, (ctx) => {
      ctx.save();
      ctx.scale(pxPerMm, pxPerMm);
      if (boardPoly.length > 2) {
        const p = new Path2D(polyToPathData(boardPoly));
        ctx.fill(p);
      } else {
        ctx.fillRect(0, 0, widthMm, heightMm);
      }
      ctx.restore();
    });

    const letterAlpha = rasteriseCoverage(w, h, (ctx) => {
      if (!font || !layout) return;
      ctx.save();
      ctx.scale(pxPerMm, pxPerMm);
      ctx.beginPath();
      drawLayout(ctx, font, layout);
      ctx.fill();
      ctx.restore();
    });

    surfaceRef.current = buildSurface({ w, h, pxPerMm, letterAlpha, boardAlpha }, carve);
    imageDataRef.current = new ImageData(w, h);
    setBuildMs(performance.now() - started);
    // surfaceKey collapses the inputs that actually change the geometry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [surfaceKey]);

  /* --- albedo: the photo if we have one, otherwise procedural timber -------- */
  const albedoKey = useMemo(
    () =>
      JSON.stringify({
        g: geometry,
        usePhoto: usePhoto && !!image,
        src: image?.element.src.slice(-48) ?? null,
        traced: tracedPoly.length,
        wood,
      }),
    [geometry, usePhoto, image, tracedPoly.length, wood],
  );

  useEffect(() => {
    const { w, h, pxPerMm } = geometry;
    if (usePhoto && image) {
      const box = tracedPoly.length > 2 ? bbox(tracedPoly) : { x: 0, y: 0, w: image.width, h: image.height };
      albedoRef.current = resampleAlbedo(image.element, box, image.width / image.naturalWidth, w, h);
    } else {
      albedoRef.current = generateWoodAlbedo(w, h, pxPerMm, wood);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [albedoKey]);

  /* --- shade ---------------------------------------------------------------- */
  const paint = (l: LightParams) => {
    const canvas = canvasRef.current;
    const surface = surfaceRef.current;
    const out = imageDataRef.current;
    if (!canvas || !surface || !out) return;
    if (canvas.width !== surface.w || canvas.height !== surface.h) {
      canvas.width = surface.w;
      canvas.height = surface.h;
    }
    shadeSurface(
      surface,
      {
        light: l,
        albedo: albedoRef.current,
        woodColour: hexToRgb(woodColour),
        letterColour: hexToRgb(letterColour),
        letterOpacity,
        background: [0, 0, 0, 0],
      },
      out,
    );
    canvas.getContext('2d')?.putImageData(out, 0, 0);
  };

  useEffect(() => {
    paint(light);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [surfaceKey, albedoKey, light, woodColour, letterColour, letterOpacity, buildMs]);

  /* --- orbiting light ------------------------------------------------------- */
  const lightRef = useRef(light);
  lightRef.current = light;

  useEffect(() => {
    if (!animate) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const next = {
        ...lightRef.current,
        azimuth: (lightRef.current.azimuth + dt * animateSpeed) % (Math.PI * 2),
      };
      lightRef.current = next;
      paint(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      // Hand the resting position back so the sliders agree with what is on screen.
      onLightChange(lightRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animate, animateSpeed]);

  /* --- drag the light directly on the workpiece ----------------------------- */
  const applyPointer = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const r = Math.min(rect.width, rect.height) / 2;
    const dx = (clientX - rect.left - rect.width / 2) / r;
    const dy = (clientY - rect.top - rect.height / 2) / r;
    const dist = Math.min(1, Math.hypot(dx, dy));
    onLightChange({
      ...lightRef.current,
      azimuth: Math.atan2(-dy, dx),
      elevation: (1 - dist * 0.92) * (Math.PI / 2),
    });
  };

  useEffect(() => {
    if (!dragging) return;
    const move = (e: PointerEvent) => {
      e.preventDefault();
      applyPointer(e.clientX, e.clientY);
    };
    const up = () => setDragging(false);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging]);

  const lightMarker = useMemo(() => {
    const len = 1 - Math.max(0, Math.min(1, light.elevation / (Math.PI / 2)));
    return {
      left: `${50 + Math.cos(light.azimuth) * len * 47}%`,
      top: `${50 - Math.sin(light.azimuth) * len * 47}%`,
    };
  }, [light.azimuth, light.elevation]);

  return (
    <div className="preview-stage" ref={wrapRef}>
      <div className="preview-frame" style={{ width: display.w, height: display.h }}>
        <canvas
          ref={canvasRef}
          className="preview-canvas"
          style={{ width: display.w, height: display.h }}
          onPointerDown={(e) => {
            if (animate) return;
            setDragging(true);
            applyPointer(e.clientX, e.clientY);
          }}
        />
        {(showTextBox || editBox) && (
          <svg
            className={`preview-overlay${editBox ? ' interactive' : ''}`}
            viewBox={`0 0 ${widthMm} ${heightMm}`}
            style={{ width: display.w, height: display.h }}
            preserveAspectRatio="none"
          >
            {editBox && onTextBoxChange ? (
              <TextBoxEditor
                rect={textBox}
                outer={{ x: 0, y: 0, w: widthMm, h: heightMm }}
                space={textBoxSpace ?? null}
                margins={margins}
                constrain={constrainTextBox}
                unit={unit}
                // The overlay is stretched to the frame, so one millimetre is this many
                // screen pixels regardless of how the pane has been resized.
                mmPerPx={widthMm / Math.max(1, display.w)}
                onChange={onTextBoxChange}
                onCommit={onTextBoxCommit}
              />
            ) : (
              <rect
                x={textBox.x}
                y={textBox.y}
                width={textBox.w}
                height={textBox.h}
                fill="none"
                stroke="#5aa7ff"
                strokeWidth={Math.max(0.25, widthMm / 900)}
                strokeDasharray={`${widthMm / 90} ${widthMm / 140}`}
              />
            )}
          </svg>
        )}
        <span className="light-marker" style={lightMarker} aria-hidden />
      </div>
      <div className="preview-hud">
        <span className="badge tip">
          {animate ? 'Light is orbiting' : 'Drag on the workpiece to move the light'}
        </span>
        <span className="badge">
          {geometry.w}×{geometry.h} px · {geometry.pxPerMm.toFixed(1)} px/mm
        </span>
        <span className="badge">surface {buildMs.toFixed(0)} ms</span>
      </div>
    </div>
  );
}
