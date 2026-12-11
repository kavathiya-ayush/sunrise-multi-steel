// Cleans up a photo of a paper bill in the browser before it is uploaded.
//   clear: stretch the light and dark levels, then sharpen the letters
//   scan:  remove shadows and uneven light (divide by the blurred background) -> dark text on white
// Everything runs on a <canvas>; nothing leaves the computer until the person presses "Use this photo".

const MAX_SIDE = 2200; // enough to read small print; keeps each upload well under 1 MB

/** Load an image file (or camera blob) into a canvas, upright, scaled to MAX_SIDE. */
export async function toCanvas(source) {
  const bmp = await createImageBitmap(source, { imageOrientation: 'from-image' });
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return c;
}

export function rotate(src, turns = 1) {
  const q = ((turns % 4) + 4) % 4;
  if (!q) return src;
  const c = document.createElement('canvas');
  [c.width, c.height] = q % 2 ? [src.height, src.width] : [src.width, src.height];
  const g = c.getContext('2d');
  g.translate(c.width / 2, c.height / 2);
  g.rotate((q * Math.PI) / 2);
  g.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

const luma = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

/** Low and high levels that leave out the darkest and brightest `cut` share of pixels. */
function levels(values, cut) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < values.length; i++) hist[values[i] | 0]++;
  const skip = values.length * cut;
  let lo = 0, hi = 255, n = 0;
  while (lo < 255 && (n += hist[lo]) <= skip) lo++;
  n = 0;
  while (hi > 0 && (n += hist[hi]) <= skip) hi--;
  return hi - lo < 16 ? [0, 255] : [lo, hi];
}

/** Box blur of a single-channel image with an integral image: fast for any radius. */
function boxBlur(src, w, h, r) {
  const sat = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += src[y * w + x];
      sat[(y + 1) * (w + 1) + x + 1] = sat[y * (w + 1) + x + 1] + row;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const sum = sat[y1 * (w + 1) + x1] - sat[y0 * (w + 1) + x1] - sat[y1 * (w + 1) + x0] + sat[y0 * (w + 1) + x0];
      out[y * w + x] = sum / ((y1 - y0) * (x1 - x0));
    }
  }
  return out;
}

/** Unsharp mask on one channel: value + amount x (value - small blur). Makes letter edges crisp. */
function sharpen(ch, w, h, amount) {
  const soft = boxBlur(ch, w, h, 1);
  for (let i = 0; i < ch.length; i++) ch[i] = ch[i] + amount * (ch[i] - soft[i]);
}

const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

function clearText(img) {
  const { data: d, width: w, height: h } = img;
  const n = w * h;
  const y = new Float32Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) y[p] = luma(d, i);
  const [lo, hi] = levels(y, 0.01);
  const k = 255 / (hi - lo);
  for (const off of [0, 1, 2]) {
    const ch = new Float32Array(n);
    for (let p = 0; p < n; p++) ch[p] = (d[p * 4 + off] - lo) * k;
    sharpen(ch, w, h, 0.8);
    for (let p = 0; p < n; p++) d[p * 4 + off] = clamp(ch[p]);
  }
  return img;
}

/**
 * Paper brightness at every pixel. Taken from the brightest pixel of small blocks (text is dark, so it
 * never pulls the estimate down: no halos), widened and smoothed, then stretched back to full size.
 */
function paperLevel(g, w, h) {
  const cell = Math.max(4, Math.round(Math.max(w, h) / 120));
  const sw = Math.ceil(w / cell), sh = Math.ceil(h / cell);
  let small = new Float32Array(sw * sh);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = ((y / cell) | 0) * sw + ((x / cell) | 0);
    if (g[y * w + x] > small[k]) small[k] = g[y * w + x];
  }
  // Widen by one block so a large letter or a thick line never makes a dark "paper" block.
  const wide = new Float32Array(sw * sh);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    let m = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const yy = y + dy, xx = x + dx;
      if (yy >= 0 && yy < sh && xx >= 0 && xx < sw && small[yy * sw + xx] > m) m = small[yy * sw + xx];
    }
    wide[y * sw + x] = m;
  }
  small = boxBlur(wide, sw, sh, 2);
  const bg = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(sh - 1, Math.max(0, (y + 0.5) / cell - 0.5)), y0 = fy | 0, y1 = Math.min(sh - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(sw - 1, Math.max(0, (x + 0.5) / cell - 0.5)), x0 = fx | 0, x1 = Math.min(sw - 1, x0 + 1), tx = fx - x0;
      const top = small[y0 * sw + x0] * (1 - tx) + small[y0 * sw + x1] * tx;
      const bot = small[y1 * sw + x0] * (1 - tx) + small[y1 * sw + x1] * tx;
      bg[y * w + x] = top * (1 - ty) + bot * ty;
    }
  }
  return bg;
}

function scan(img) {
  const { data: d, width: w, height: h } = img;
  const n = w * h;
  const g = new Float32Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) g[p] = luma(d, i);
  // Divide by the paper brightness: shadows and uneven light disappear, the paper becomes even.
  const bg = paperLevel(g, w, h);
  for (let p = 0; p < n; p++) g[p] = Math.min(1, g[p] / Math.max(bg[p], 8));
  // Paper is now close to 1. Anything a little darker than paper stays white; ink is stretched to black.
  const sorted = Float32Array.from(g).sort();
  const ink = sorted[Math.floor(n * 0.005)];
  const white = 0.9;
  for (let p = 0; p < n; p++) {
    const v = Math.max(0, Math.min(1, (g[p] - ink) / Math.max(white - ink, 0.05)));
    g[p] = 255 * Math.pow(v, 1.8); // darker strokes, clean white paper
  }
  sharpen(g, w, h, 0.5);
  for (let p = 0, i = 0; p < n; p++, i += 4) d[i] = d[i + 1] = d[i + 2] = clamp(g[p]);
  return img;
}

/** A new canvas with the chosen fix applied: 'original', 'clear' or 'scan'. */
export function applyFix(src, mode) {
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(src, 0, 0);
  if (mode === 'original') return c;
  const img = g.getImageData(0, 0, c.width, c.height);
  g.putImageData(mode === 'scan' ? scan(img) : clearText(img), 0, 0);
  return c;
}

/**
 * How sharp the photo is: variance of the Laplacian on a small grey copy.
 * Under ~25 the text is usually too blurred to read even after sharpening.
 */
export function sharpness(src) {
  const scale = Math.min(1, 800 / Math.max(src.width, src.height));
  const w = Math.max(3, Math.round(src.width * scale)), h = Math.max(3, Math.round(src.height * scale));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(src, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const y = new Float32Array(w * h);
  for (let p = 0; p < w * h; p++) y[p] = luma(d, p * 4);
  let sum = 0, sum2 = 0, n = 0;
  for (let r = 1; r < h - 1; r++) {
    for (let x = 1; x < w - 1; x++) {
      const p = r * w + x;
      const lap = y[p - w] + y[p + w] + y[p - 1] + y[p + 1] - 4 * y[p];
      sum += lap; sum2 += lap * lap; n++;
    }
  }
  const mean = sum / n;
  return sum2 / n - mean * mean;
}

export const BLURRY = 25;
export const SOFT = 60;

export const toJpeg = (canvas, quality = 0.85) => new Promise((ok, bad) =>
  canvas.toBlob((b) => (b ? ok(b) : bad(new Error('Could not prepare the photo'))), 'image/jpeg', quality));
