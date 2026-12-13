import { DART } from './constants.ts';
import type { Dart } from './types.ts';

type Ctx = CanvasRenderingContext2D;

/** A dart pointing along d.angle with its tip at (d.x, d.y). */
export function drawDart(ctx: Ctx, d: Dart) {
  const alpha = d.dropped > 0 ? Math.min(1, d.dropped / 0.5) : 1;
  const L = DART.length;
  const speed = Math.hypot(d.vx, d.vy);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(d.x, d.y);
  ctx.rotate(d.angle);

  if (d.dropped <= 0 && speed > 600) {
    const trail = Math.min(140, speed * 0.05);
    const grd = ctx.createLinearGradient(-L - trail, 0, -L, 0);
    grd.addColorStop(0, 'rgba(255,255,255,0)');
    grd.addColorStop(1, 'rgba(255,255,255,0.35)');
    ctx.strokeStyle = grd;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-L - trail, 0);
    ctx.lineTo(-L, 0);
    ctx.stroke();
  }

  // shaft
  ctx.strokeStyle = '#d6d3d1';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-L, 0);
  ctx.lineTo(-4, 0);
  ctx.stroke();
  // barrel
  ctx.fillStyle = '#57534e';
  ctx.fillRect(-L * 0.55, -2.5, L * 0.35, 5);
  // tip
  ctx.fillStyle = '#e7e5e4';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-8, -2.5);
  ctx.lineTo(-8, 2.5);
  ctx.fill();
  // flights
  const flight = d.owner === 'me' ? '#ef4444' : '#38bdf8';
  ctx.fillStyle = flight;
  ctx.beginPath();
  ctx.moveTo(-L + 10, 0);
  ctx.lineTo(-L - 2, -8);
  ctx.lineTo(-L - 4, 0);
  ctx.lineTo(-L - 2, 8);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}
