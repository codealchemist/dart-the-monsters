import type { SkinDef } from './types.ts';

/**
 * Loads a skin's images and hands out bitmaps rasterized at the exact on-screen
 * size, so SVGs stay crisp and Safari doesn't re-render vectors every frame.
 */
export class LoadedSkin {
  private body = new Image();
  private arm = new Image();
  private ready = false;
  private cache = new Map<string, CanvasImageSource>();

  constructor(readonly def: SkinDef) {
    this.body.src = def.body.src;
    this.arm.src = def.arm.src;
    void Promise.all([this.body.decode(), this.arm.decode()])
      .then(() => (this.ready = true))
      .catch(() => console.warn(`Could not load skin "${def.id}"`));
  }

  get loaded() {
    return this.ready;
  }

  /** Bitmap for the body or arm at `pxPerUnit` device pixels per world unit. */
  bitmap(part: 'body' | 'arm', pxPerUnit: number): CanvasImageSource | null {
    if (!this.ready) return null;
    const meta = this.def[part];
    const k = this.def.scale * pxPerUnit;
    const w = Math.max(1, Math.round(meta.w * k));
    const h = Math.max(1, Math.round(meta.h * k));
    const key = `${part}:${w}x${h}`;
    let bmp = this.cache.get(key);
    if (!bmp) {
      if (this.cache.size > 8) this.cache.clear();
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const cx = c.getContext('2d')!;
      cx.imageSmoothingQuality = 'high'; // big generated PNGs shrink a lot
      cx.drawImage(part === 'body' ? this.body : this.arm, 0, 0, w, h);
      bmp = c;
      this.cache.set(key, bmp);
    }
    return bmp;
  }
}
