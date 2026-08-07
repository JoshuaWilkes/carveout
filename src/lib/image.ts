/**
 * Photo handling.
 *
 * Uploads are resampled down to a working resolution before anything touches
 * them: the flood fill, the distance transforms and the contour trace all scale
 * with pixel count, and a modern phone photo is a hundred times more detail than
 * an outline needs. The traced outline is only ever used through its bounding box,
 * which is then mapped onto the dimensions the user types in, so working at a
 * reduced resolution costs nothing in accuracy.
 */

export interface LoadedImage {
  element: HTMLImageElement;
  /** Working resolution used for selection and tracing. */
  width: number;
  height: number;
  naturalWidth: number;
  naturalHeight: number;
  data: ImageData;
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('That image could not be read.'));
    img.src = src;
  });
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('That file could not be read.'));
    reader.readAsDataURL(file);
  });
}

function canvasOf(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('This browser would not provide a 2D canvas.');
  return { canvas, ctx };
}

export async function loadImageData(src: string, maxDim = 1400): Promise<LoadedImage> {
  const element = await loadImageElement(src);
  const nw = element.naturalWidth || element.width;
  const nh = element.naturalHeight || element.height;
  const scale = Math.min(1, maxDim / Math.max(nw, nh));
  const w = Math.max(1, Math.round(nw * scale));
  const h = Math.max(1, Math.round(nh * scale));

  const { ctx } = canvasOf(w, h);
  ctx.drawImage(element, 0, 0, w, h);
  return {
    element,
    width: w,
    height: h,
    naturalWidth: nw,
    naturalHeight: nh,
    data: ctx.getImageData(0, 0, w, h),
  };
}

/** Re-encode an upload so a saved project stays a sensible size. */
export async function normaliseUpload(
  file: File,
  maxDim = 1800,
): Promise<{ dataUrl: string; width: number; height: number }> {
  const raw = await fileToDataUrl(file);
  const element = await loadImageElement(raw);
  const nw = element.naturalWidth || element.width;
  const nh = element.naturalHeight || element.height;
  const scale = Math.min(1, maxDim / Math.max(nw, nh));

  // Small PNGs keep their transparency; anything else becomes a JPEG so a photo
  // doesn't push a saved project into the tens of megabytes.
  const keepPng = file.type === 'image/png' && raw.length < 3_000_000 && scale === 1;
  if (keepPng) return { dataUrl: raw, width: nw, height: nh };

  const w = Math.max(1, Math.round(nw * scale));
  const h = Math.max(1, Math.round(nh * scale));
  const { canvas, ctx } = canvasOf(w, h);
  if (file.type !== 'image/png') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
  }
  ctx.drawImage(element, 0, 0, w, h);
  const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
  return { dataUrl: canvas.toDataURL(type, 0.9), width: w, height: h };
}

/**
 * Resample the photo so it lines up with the carving preview: the traced outline's
 * bounding box in the photo is stretched onto the workpiece rectangle in mm.
 */
export function resampleAlbedo(
  element: HTMLImageElement,
  sourceBox: { x: number; y: number; w: number; h: number },
  sourceScale: number,
  outW: number,
  outH: number,
): Uint8ClampedArray {
  const { ctx } = canvasOf(outW, outH);
  ctx.imageSmoothingQuality = 'high';
  // sourceBox is in working-resolution pixels; scale it back to the original photo.
  const sx = sourceBox.x / sourceScale;
  const sy = sourceBox.y / sourceScale;
  const sw = Math.max(1, sourceBox.w / sourceScale);
  const sh = Math.max(1, sourceBox.h / sourceScale);
  ctx.drawImage(element, sx, sy, sw, sh, 0, 0, outW, outH);
  return ctx.getImageData(0, 0, outW, outH).data;
}

/** Rasterise a path callback into a single-channel coverage buffer. */
export function rasteriseCoverage(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
): Uint8ClampedArray {
  const { ctx } = canvasOf(w, h);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#fff';
  draw(ctx);
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const out = new Uint8ClampedArray(w * h);
  for (let i = 0, p = 3; i < out.length; i++, p += 4) out[i] = rgba[p];
  return out;
}
