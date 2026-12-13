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

export const cloneImg = (img: Img): Img => ({ data: new Uint8ClampedArray(img.data), width: img.width, height: img.height });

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
export function borderColor(img: Img): [number, number, number] {
  const idx = borderIndexes(img);
  const ch = [0, 1, 2].map((c) => idx.map((i) => img.data[i * 4 + c]).sort((a, b) => a - b));
  const mid = Math.floor(idx.length / 2);
  return [ch[0][mid], ch[1][mid], ch[2][mid]];
}

const dist = (d: Uint8ClampedArray, i: number, c: [number, number, number]) =>
  Math.hypot(d[i * 4] - c[0], d[i * 4 + 1] - c[1], d[i * 4 + 2] - c[2]);

/**
 * Flood-fills the background from the edges, making every connected pixel within
 * `tolerance` (RGB distance) of the border color transparent. Pixels just past the
 * edge of the fill fade out, so outlines don't keep a halo of background color.
 */
export function removeBackground(img: Img, tolerance: number): Img {
  const out = cloneImg(img);
  const { data } = out;
  const { width: w, height: h } = img;
  const bg = borderColor(img);
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  for (const i of borderIndexes(img)) {
    if (!seen[i] && (data[i * 4 + 3] < ALPHA_MIN || dist(data, i, bg) <= tolerance)) {
      seen[i] = 1;
      stack.push(i);
    }
  }
  const edge: number[] = [];
  while (stack.length) {
    const i = stack.pop()!;
    data[i * 4 + 3] = 0;
    const x = i % w;
    const y = (i / w) | 0;
    for (const n of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
      if (n < 0 || seen[n]) continue;
      seen[n] = 1;
      if (data[n * 4 + 3] < ALPHA_MIN || dist(data, n, bg) <= tolerance) stack.push(n);
      else edge.push(n);
    }
  }
  // soften the boundary: pixels still close to the background color get partial alpha
  for (const i of edge) {
    const d = dist(data, i, bg);
    if (d < tolerance * 2) data[i * 4 + 3] = Math.round(data[i * 4 + 3] * ((d - tolerance) / tolerance));
  }
  return out;
}

/** Labels 4-connected opaque regions. */
export function labelComponents(img: Img): { labels: Int32Array; components: Component[] } {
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
      for (const n of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (n >= 0 && !labels[n] && data[n * 4 + 3] >= ALPHA_MIN) {
          labels[n] = id;
          stack.push(n);
        }
      }
    }
    components.push({ id, count, box: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } });
  }
  return { labels, components };
}

export const union = (a: Box, b: Box): Box => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

const grow = (b: Box, m: number): Box => ({ x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m });
const contains = (b: Box, x: number, y: number) => x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h;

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
  const bx0 = Math.max(0, Math.floor(within.x));
  const by0 = Math.max(0, Math.floor(within.y));
  const bx1 = Math.min(img.width, Math.ceil(within.x + within.w));
  const by1 = Math.min(img.height, Math.ceil(within.y + within.h));
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = by0; y < by1; y++)
    for (let x = bx0; x < bx1; x++) {
      const i = y * w + x;
      if (data[i * 4 + 3] >= 8 && keep(i)) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  if (x1 < 0) return null;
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
