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

  // powered darts: orange when exploding, cyan when piercing (colors match the shop and HUD)
  const power = d.explode ? '249,115,22' : d.pierce ? '34,211,238' : null;
  if (d.dropped <= 0 && (speed > 600 || (power && speed > 150))) {
    const trail = Math.min(140, Math.max(power ? 40 : 0, speed * 0.05));
    const grd = ctx.createLinearGradient(-L - trail, 0, -L, 0);
    grd.addColorStop(0, `rgba(${power ?? '255,255,255'},0)`);
    grd.addColorStop(1, `rgba(${power ?? '255,255,255'},${power ? 0.75 : 0.35})`);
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
  if (power && d.dropped <= 0) {
    // glow: a bigger, faint tip behind the real one (cheaper than shadowBlur on a 15-dart fan)
    ctx.fillStyle = `rgba(${power},0.35)`;
    ctx.beginPath();
    ctx.moveTo(6, 0);
    ctx.lineTo(-12, -6);
    ctx.lineTo(-12, 6);
    ctx.fill();
  }
  ctx.fillStyle = power ? `rgb(${power})` : '#e7e5e4';
  ctx.beginPath();
  ctx.moveTo(2, 0);
  ctx.lineTo(-9, -3);
  ctx.lineTo(-9, 3);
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
