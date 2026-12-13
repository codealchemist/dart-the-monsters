import { drawDart } from '../draw-dart.ts';
import { DEFAULT_Z } from '../../../shared/skin-manifest.ts';
import type { Dart } from '../types.ts';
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

export { DEFAULT_Z } from '../../../shared/skin-manifest.ts';

// ------------------------------------------------------------ arm animation
// Shared by the game and the Skin Lab, so the lab previews exactly what you play.

export const ARM = {
  /** seconds of follow-through after a throw */
  throwTime: 0.3,
  /** seconds before a new dart appears in the hand */
  reload: 0.28,
  /** reach while aiming (cocked back) */
  cocked: 0.82,
  /** extra reach at the start of the follow-through */
  followThrough: 0.18,
  /** how fast the arm turns toward its target (per second) */
  follow: 18,
  /** drags shorter than this (screen px) don't aim */
  deadzone: 12,
} as const;

/** Where the arm wants to point: the aim, the throw, or a gently swaying rest. */
export function armTarget(restAngle: number, time: number, aim: { dx: number; dy: number } | null, throwAnim: number, throwAngle: number) {
  if (aim && Math.hypot(aim.dx, aim.dy) > ARM.deadzone) return Math.atan2(aim.dy, aim.dx);
  if (throwAnim > 0) return throwAngle;
  return restAngle + Math.sin(time * 2) * 0.06;
}

/** Turns `angle` toward `target` the short way round. */
export function stepArm(angle: number, target: number, dt: number) {
  const diff = Math.atan2(Math.sin(target - angle), Math.cos(target - angle));
  return angle + diff * Math.min(1, dt * ARM.follow);
}

export const armExtend = (aiming: boolean, throwAnim: number) => (aiming ? ARM.cocked : 1 + ARM.followThrough * throwAnim);

/** Lean into each throw, breathe while idle. */
export const bodyLean = (throwAnim: number, armAngle: number) => throwAnim * Math.cos(armAngle) * 0.12;
export const bodyBreathe = (time: number) => 1 + Math.sin(time * 2.4) * 0.015;

// ------------------------------------------------------------ drawing

/** reused every frame for the held dart, so drawing allocates nothing */
const heldDart: Dart = { x: 0, y: 0, px: 0, py: 0, vx: 0, vy: 0, owner: 'me', angle: 0, dropped: 0 };

function drawArm(ctx: CanvasRenderingContext2D, arm: CanvasImageSource, def: SkinDef, pose: SkinPose) {
  const s = skinShoulder(def, pose.x, pose.y);
  const reach = (def.arm.handX - def.arm.pivotX) * def.scale;
  const a = pose.armAngle;
  if (pose.holdingDart) {
    const len = reach * pose.armExtend + 20;
    heldDart.x = s.x + Math.cos(a) * len;
    heldDart.y = s.y + Math.sin(a) * len;
    heldDart.angle = a;
    drawDart(ctx, heldDart);
  }
  ctx.save();
  ctx.translate(s.x, s.y);
  ctx.rotate(a);
  ctx.drawImage(arm, (pose.armExtend - 1) * reach - def.arm.pivotX * def.scale, -def.arm.pivotY * def.scale, def.arm.w * def.scale, def.arm.h * def.scale);
  ctx.restore();
}

/**
 * Draws the shadow, then the body and the arm (with its held dart) in `z` order.
 * Shared by the game and the Skin Lab so what you calibrate is exactly what you
 * play. `pxPerUnit` is device pixels per world unit (picks the bitmap size).
 * Returns false while images are loading.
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
  // equal z keeps body first
  const armOnTop = (def.arm.z ?? DEFAULT_Z.arm) >= (def.body.z ?? DEFAULT_Z.body);
  if (!armOnTop) drawArm(ctx, arm, def, pose);
  ctx.drawImage(body, x - def.body.anchorX * def.scale, y - def.body.anchorY * def.scale, bw, bh);
  if (armOnTop) drawArm(ctx, arm, def, pose);
  ctx.restore();
  return true;
}
