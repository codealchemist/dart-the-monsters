import classicArm from '../../assets/skins/classic/arm.svg?url';
import classicBody from '../../assets/skins/classic/body.svg?url';
import rangerArm from '../../assets/skins/ranger/arm.svg?url';
import rangerBody from '../../assets/skins/ranger/body.svg?url';
import type { SkinDef } from './types.ts';

export type { SkinDef } from './types.ts';

export const SKINS: SkinDef[] = [
  {
    id: 'ranger',
    name: 'Ranger',
    body: { src: rangerBody, w: 240, h: 260, anchorX: 120, anchorY: 150, shoulderX: 160, shoulderY: 122 },
    arm: { src: rangerArm, w: 120, h: 44, pivotX: 16, pivotY: 22, handX: 98 },
    scale: 0.52,
    restAngle: -0.75,
  },
  {
    id: 'classic',
    name: 'Classic',
    body: { src: classicBody, w: 240, h: 260, anchorX: 120, anchorY: 150, shoulderX: 166, shoulderY: 128 },
    arm: { src: classicArm, w: 120, h: 44, pivotX: 16, pivotY: 22, handX: 96 },
    scale: 0.5,
    restAngle: -0.75,
  },
];

const KEY = 'dart-the-monsters:skin';

export function getSkinId(): string {
  const id = localStorage.getItem(KEY);
  return SKINS.some((s) => s.id === id) ? id! : SKINS[0].id;
}

export function setSkinId(id: string) {
  localStorage.setItem(KEY, id);
}

export function skinById(id: string): SkinDef {
  return SKINS.find((s) => s.id === id) ?? SKINS[0];
}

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
      c.getContext('2d')!.drawImage(part === 'body' ? this.body : this.arm, 0, 0, w, h);
      bmp = c;
      this.cache.set(key, bmp);
    }
    return bmp;
  }
}
