import { describe, expect, it } from 'vitest';
import { detectPieces, extract, hasOpaqueBorder, removeBackground, type Img } from '../src/lab/sheet.ts';

/** Builds an image from rectangles painted over a background (null = transparent). */
function sheet(w: number, h: number, bg: [number, number, number] | null, rects: [number, number, number, number, [number, number, number]][]): Img {
  const data = new Uint8ClampedArray(w * h * 4);
  const paint = (x: number, y: number, c: [number, number, number]) => data.set([...c, 255], (y * w + x) * 4);
  if (bg) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) paint(x, y, bg);
  for (const [rx, ry, rw, rh, c] of rects) for (let y = ry; y < ry + rh; y++) for (let x = rx; x < rx + rw; x++) paint(x, y, c);
  return { data, width: w, height: h };
}

const alphaAt = (img: Img, x: number, y: number) => img.data[(y * img.width + x) * 4 + 3];

describe('background removal', () => {
  it('detects and clears a solid background, keeping the shapes', () => {
    const img = sheet(60, 40, [250, 250, 250], [[5, 5, 20, 30, [30, 120, 40]]]);
    expect(hasOpaqueBorder(img)).toBe(true);
    const out = removeBackground(img, 30);
    expect(alphaAt(out, 0, 0)).toBe(0);
    expect(alphaAt(out, 50, 20)).toBe(0);
    expect(alphaAt(out, 10, 10)).toBe(255);
  });
  it('does not eat background-colored areas enclosed by the shape', () => {
    // a white eye inside a green body, on a white background
    const img = sheet(40, 40, [255, 255, 255], [[5, 5, 30, 30, [30, 120, 40]], [15, 15, 6, 6, [255, 255, 255]]]);
    const out = removeBackground(img, 30);
    expect(alphaAt(out, 17, 17)).toBe(255);
  });
  it('leaves transparent sheets alone', () => {
    expect(hasOpaqueBorder(sheet(20, 20, null, [[5, 5, 5, 5, [1, 2, 3]]]))).toBe(false);
  });
});

describe('detectPieces', () => {
  it('picks the biggest shape as the body and the next as the arm', () => {
    const img = sheet(100, 60, null, [
      [5, 5, 30, 50, [30, 120, 40]], // body
      [50, 25, 40, 10, [40, 140, 60]], // arm
    ]);
    const d = detectPieces(img);
    expect(d.body?.box).toEqual({ x: 5, y: 5, w: 30, h: 50 });
    expect(d.arm?.box).toEqual({ x: 50, y: 25, w: 40, h: 10 });
  });
  it('merges small loose bits into the nearby piece and drops far specks', () => {
    const img = sheet(200, 80, null, [
      [5, 5, 40, 60, [30, 120, 40]], // body
      [100, 30, 50, 12, [40, 140, 60]], // arm
      [152, 32, 3, 3, [90, 60, 30]], // detached fingertip next to the arm
      [195, 75, 2, 2, [0, 0, 0]], // speck in the corner
    ]);
    const d = detectPieces(img);
    expect(d.arm?.box).toEqual({ x: 100, y: 30, w: 55, h: 12 });
    expect(d.body?.box).toEqual({ x: 5, y: 5, w: 40, h: 60 });
  });
  it('reports no arm when there is only one real shape', () => {
    const d = detectPieces(sheet(50, 50, null, [[5, 5, 30, 30, [1, 2, 3]], [45, 45, 1, 1, [1, 2, 3]]]));
    expect(d.body).not.toBeNull();
    expect(d.arm).toBeNull();
  });
});

describe('extract', () => {
  it('cuts out only the kept pixels, trimmed with padding', () => {
    const img = sheet(100, 60, null, [[5, 5, 30, 50, [30, 120, 40]], [50, 25, 40, 10, [40, 140, 60]]]);
    const d = detectPieces(img);
    const ids = new Set(d.arm!.ids);
    const arm = extract(img, { x: 0, y: 0, w: 100, h: 60 }, (i) => ids.has(d.labels[i]), 2)!;
    expect([arm.width, arm.height]).toEqual([44, 14]);
    expect(arm.data[(2 * arm.width + 2) * 4 + 3]).toBe(255); // first arm pixel after padding
    expect(arm.data[3]).toBe(0); // padding is transparent
  });
});
