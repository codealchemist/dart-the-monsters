/**
 * Sprite-sheet processing for the Skin Lab: clear a solid background, find the
 * separate shapes, pick the body and the arm, and cut them out. Works on plain
 * RGBA buffers so it runs (and is tested) without a DOM.
 */

export interface Img {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Component {
  id: number;
  count: number;
  box: Box;
}

export interface Piece {
  box: Box;
  /** component ids that make up this piece */
  ids: number[];
}

export interface Detection {
  /** component id per pixel, 0 = transparent */
  labels: Int32Array;
  components: Component[];
  body: Piece | null;
  arm: Piece | null;
}

const ALPHA_MIN = 32;

const cloneImg = (img: Img): Img => ({ data: new Uint8ClampedArray(img.data), width: img.width, height: img.height });

function borderIndexes(img: Img): number[] {
  const { width: w, height: h } = img;
  const out: number[] = [];
  for (let x = 0; x < w; x++) out.push(x, (h - 1) * w + x);
  for (let y = 1; y < h - 1; y++) out.push(y * w, y * w + w - 1);
  return out;
}

/** True when the image has a solid (non-transparent) background to remove. */
export function hasOpaqueBorder(img: Img): boolean {
  const idx = borderIndexes(img);
  let opaque = 0;
  for (const i of idx) if (img.data[i * 4 + 3] > 250) opaque++;
  return opaque / idx.length > 0.9;
}

/** Median color of the border pixels: the background color, for generated art. */
function borderColor(img: Img, idx: number[]): [number, number, number] {
  const out: number[] = [];
  for (let c = 0; c < 3; c++) {
    const hist = new Uint32Array(256);
    for (const i of idx) hist[img.data[i * 4 + c]]++;
    let seen = 0;
    let v = 0;
    while ((seen += hist[v]) <= idx.length / 2) v++;
    out.push(v);
  }
  return out as [number, number, number];
}

/** Squared RGB distance (no sqrt: it runs for every pixel). */
const dist2 = (d: Uint8ClampedArray, i: number, c: [number, number, number]) => {
  const r = d[i * 4] - c[0];
  const g = d[i * 4 + 1] - c[1];
  const b = d[i * 4 + 2] - c[2];
  return r * r + g * g + b * b;
};

/** Calls `fn` for each 4-connected neighbour of pixel `i`. */
function forNeighbors(i: number, w: number, h: number, fn: (n: number) => void) {
  const x = i % w;
  if (x > 0) fn(i - 1);
  if (x < w - 1) fn(i + 1);
  if (i >= w) fn(i - w);
  if (i < w * (h - 1)) fn(i + w);
}

/** Bounds of the pixels with alpha >= `alphaMin` (and `keep`), or null if none. */
export function opaqueBox(img: Img, alphaMin: number, within: Box = { x: 0, y: 0, w: img.width, h: img.height }, keep?: (i: number) => boolean): Box | null {
  const { width: w, data } = img;
  const bx0 = Math.max(0, Math.floor(within.x));
  const by0 = Math.max(0, Math.floor(within.y));
  const bx1 = Math.min(img.width, Math.ceil(within.x + within.w));
  const by1 = Math.min(img.height, Math.ceil(within.y + within.h));
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = by0; y < by1; y++)
    for (let x = bx0; x < bx1; x++) {
      const i = y * w + x;
      if (data[i * 4 + 3] >= alphaMin && (!keep || keep(i))) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * Flood-fills the background from the edges, making every connected pixel within
 * `tolerance` (RGB distance) of the border color transparent. Pixels just past the
 * edge of the fill fade out, so outlines don't keep a halo of background color.
 */
export function removeBackground(img: Img, tolerance: number): Img {
  const out = cloneImg(img);
  const { data } = out;
  const { width: w, height: h } = img;
  const border = borderIndexes(img);
  const bg = borderColor(img, border);
  const tol2 = tolerance * tolerance;
  const isBg = (i: number) => data[i * 4 + 3] < ALPHA_MIN || dist2(data, i, bg) <= tol2;
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  for (const i of border) {
    if (!seen[i] && isBg(i)) {
      seen[i] = 1;
      stack.push(i);
    }
  }
  const edge: number[] = [];
  while (stack.length) {
    const i = stack.pop()!;
    data[i * 4 + 3] = 0;
    forNeighbors(i, w, h, (n) => {
      if (seen[n]) return;
      seen[n] = 1;
      if (isBg(n)) stack.push(n);
      else edge.push(n);
    });
  }
  // soften the boundary: pixels still close to the background color get partial alpha
  for (const i of edge) {
    const d = Math.sqrt(dist2(data, i, bg));
    if (d < tolerance * 2) data[i * 4 + 3] = Math.round(data[i * 4 + 3] * ((d - tolerance) / tolerance));
  }
  return out;
}

/** Labels 4-connected opaque regions. */
function labelComponents(img: Img): { labels: Int32Array; components: Component[] } {
  const { width: w, height: h, data } = img;
  const labels = new Int32Array(w * h);
  const components: Component[] = [];
  const stack: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (labels[start] || data[start * 4 + 3] < ALPHA_MIN) continue;
    const id = components.length + 1;
    let count = 0;
    let x0 = w, y0 = h, x1 = 0, y1 = 0;
    labels[start] = id;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      count++;
      const x = i % w;
      const y = (i / w) | 0;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      forNeighbors(i, w, h, (n) => {
        if (!labels[n] && data[n * 4 + 3] >= ALPHA_MIN) {
          labels[n] = id;
          stack.push(n);
        }
      });
    }
    components.push({ id, count, box: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } });
  }
  return { labels, components };
}

const union = (a: Box, b: Box): Box => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

const grow = (b: Box, m: number): Box => ({ x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m });
export const contains = (b: Box, x: number, y: number) => x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h;

/**
 * Biggest shape = body, next big one = arm. Small loose bits (a detached finger,
 * a sparkle) join whichever piece they sit next to; far-away specks are dropped.
 */
export function detectPieces(img: Img): Detection {
  const { labels, components } = labelComponents(img);
  const sorted = [...components].sort((a, b) => b.count - a.count);
  const [first, second] = sorted;
  if (!first) return { labels, components, body: null, arm: null };
  const body: Piece = { box: first.box, ids: [first.id] };
  const arm: Piece | null = second && second.count > first.count * 0.02 ? { box: second.box, ids: [second.id] } : null;
  const margin = Math.round(Math.max(img.width, img.height) * 0.03);
  for (const c of sorted.slice(arm ? 2 : 1)) {
    const cx = c.box.x + c.box.w / 2;
    const cy = c.box.y + c.box.h / 2;
    for (const p of arm ? [arm, body] : [body]) {
      if (contains(grow(p.box, margin), cx, cy)) {
        p.ids.push(c.id);
        p.box = union(p.box, c.box);
        break;
      }
    }
  }
  return { labels, components, body, arm };
}

/**
 * Copies the pixels for which `keep(index)` is true, trimmed to their bounds plus
 * a little padding. Returns null if nothing is kept.
 */
export function extract(img: Img, within: Box, keep: (i: number) => boolean, pad = 4): Img | null {
  const { width: w, data } = img;
  const box = opaqueBox(img, 8, within, keep);
  if (!box) return null;
  const x0 = box.x, y0 = box.y, x1 = box.x + box.w - 1, y1 = box.y + box.h - 1;
  const ow = x1 - x0 + 1 + pad * 2;
  const oh = y1 - y0 + 1 + pad * 2;
  const out = new Uint8ClampedArray(ow * oh * 4);
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const i = y * w + x;
      if (data[i * 4 + 3] < 8 || !keep(i)) continue;
      const o = ((y - y0 + pad) * ow + (x - x0 + pad)) * 4;
      out.set(data.subarray(i * 4, i * 4 + 4), o);
    }
  return { data: out, width: ow, height: oh };
}
