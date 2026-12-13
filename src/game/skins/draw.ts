import { drawDart } from '../draw-dart.ts';
import type { LoadedSkin } from './loaded.ts';
import type { SkinDef } from './types.ts';

/** Everything that changes frame to frame when drawing a player skin. */
export interface SkinPose {
  /** world position of the body's anchor point */
  x: number;
  y: number;
  /** arm angle in radians (0 = right, -π/2 = up) */
  armAngle: number;
  /** arm reach: <1 cocked back while aiming, >1 just after a throw */
  armExtend: number;
  /** body tilt in radians around the feet */
  lean: number;
  /** idle breathing squash, ~1 */
  breathe: number;
  /** horizontal shake when hurt, world units */
  shakeX: number;
  /** draw a dart in the hand */
  holdingDart: boolean;
}

export function skinShoulder(def: SkinDef, x: number, y: number) {
  return {
    x: x + (def.body.shoulderX - def.body.anchorX) * def.scale,
    y: y + (def.body.shoulderY - def.body.anchorY) * def.scale,
  };
}

export function skinHand(def: SkinDef, x: number, y: number, angle: number, extend: number) {
  const s = skinShoulder(def, x, y);
  const len = (def.arm.handX - def.arm.pivotX) * def.scale * extend;
  return { x: s.x + Math.cos(angle) * len, y: s.y + Math.sin(angle) * len };
}

/** Default drawing order of each part; a skin can override it with `z`. */
export const DEFAULT_Z = { body: 0, arm: 1 } as const;

/**
 * Draws the shadow, then the body and the arm (with its held dart) in `z` order. Shared by the game and the Skin Lab so
 * what you calibrate is exactly what you play. `pxPerUnit` is device pixels per
 * world unit (picks the bitmap size). Returns false while images are loading.
 */
export function drawSkin(ctx: CanvasRenderingContext2D, skin: LoadedSkin, pose: SkinPose, pxPerUnit: number): boolean {
  const def = skin.def;
  const body = skin.bitmap('body', pxPerUnit);
  const arm = skin.bitmap('arm', pxPerUnit);
  if (!body || !arm) return false;
  const { x, y } = pose;
  const bw = def.body.w * def.scale;
  const bh = def.body.h * def.scale;
  const feetY = y + (def.body.h - def.body.anchorY) * def.scale - 8;

  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(x, feetY, bw * 0.4, 11, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.translate(pose.shakeX, 0);
  ctx.translate(x, feetY);
  ctx.rotate(pose.lean);
  ctx.scale(1 / pose.breathe, pose.breathe);
  ctx.translate(-x, -feetY);

  const drawBody = () => ctx.drawImage(body, x - def.body.anchorX * def.scale, y - def.body.anchorY * def.scale, bw, bh);
  const drawArm = () => {
    if (pose.holdingDart) {
      const h = skinHand(def, x, y, pose.armAngle, pose.armExtend);
      const a = pose.armAngle;
      drawDart(ctx, { x: h.x + Math.cos(a) * 20, y: h.y + Math.sin(a) * 20, px: 0, py: 0, vx: 0, vy: 0, owner: 'me', angle: a, dropped: 0 });
    }
    const s = skinShoulder(def, x, y);
    const ext = (pose.armExtend - 1) * (def.arm.handX - def.arm.pivotX) * def.scale;
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.rotate(pose.armAngle);
    ctx.drawImage(arm, ext - def.arm.pivotX * def.scale, -def.arm.pivotY * def.scale, def.arm.w * def.scale, def.arm.h * def.scale);
    ctx.restore();
  };
  // stable sort: equal z keeps the listed order (body first)
  const layers = [
    { z: def.body.z ?? DEFAULT_Z.body, draw: drawBody },
    { z: def.arm.z ?? DEFAULT_Z.arm, draw: drawArm },
  ].sort((a, b) => a.z - b.z);
  for (const l of layers) l.draw();
  ctx.restore();
  return true;
}
