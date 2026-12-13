import { ATTACK_Y, chargedSpeed, DART, LIVES } from './constants.ts';
import { drawDart } from './draw-dart.ts';
import { bodyBreathe, bodyLean, drawSkin } from './skins/draw.ts';
import type { Game } from './Game.ts';
import { persp } from './hit.ts';
import { HOP } from './waves.ts';
import { BLAST_LIFE, type Blast, type Monster } from './types.ts';
import { formatNumber, type Badge } from './upgrades.ts';
import { resultsDone, type WaveReport } from './report.ts';
import { COIN_COUNT_TIME, DEATH_DELAY } from './constants.ts';

type Ctx = CanvasRenderingContext2D;

/** Static grass tufts, positioned as fractions of the screen so they survive resizes. */
const decor = Array.from({ length: 70 }, () => ({
  fx: Math.random(),
  fy: 0.08 + Math.random() * 0.92,
  hue: 100 + Math.random() * 40,
  w: 0.6 + Math.random() * 0.8,
}));

export function render(g: Game) {
  const ctx = g.ctx;
  const k = g.dpr * g.scale;
  ctx.setTransform(k, 0, 0, k, 0, 0);
  if (g.shake > 0) ctx.translate((Math.random() - 0.5) * g.shake, (Math.random() - 0.5) * g.shake);

  drawBackground(ctx, g);
  if (g.partner) drawLinkedEdge(ctx, g);

  const sorted = [...g.monsters].sort((a, b) => a.y - b.y);
  for (const m of sorted) drawMonster(ctx, m, g);
  drawFog(ctx, g);

  if (g.state !== 'over' && g.state !== 'idle') drawPlayer(ctx, g);
  for (const d of g.darts) drawDart(ctx, d);
  for (const b of g.blasts) drawBlast(ctx, b);

  for (const p of g.particles) {
    ctx.globalAlpha = Math.max(0, p.life / p.max);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size * (0.5 + 0.5 * (p.life / p.max)), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const t of g.texts) {
    ctx.globalAlpha = Math.min(1, t.life * 2);
    text(ctx, t.text, t.x, t.y, 26, t.color);
  }
  ctx.globalAlpha = 1;

  if (g.slowLeft > 0) drawSlowTime(ctx, g);

  if (g.hurtFlash > 0) {
    const grd = ctx.createLinearGradient(0, g.H, 0, g.H - 400);
    grd.addColorStop(0, `rgba(220,38,38,${0.45 * g.hurtFlash})`);
    grd.addColorStop(1, 'rgba(220,38,38,0)');
    ctx.fillStyle = grd;
    ctx.fillRect(0, g.H - 400, g.W, 400);
  }

  ctx.setTransform(k, 0, 0, k, 0, 0);
  const hudBottom = g.state !== 'idle' ? drawHud(ctx, g) : 0;
  if (g.banner) drawBanner(ctx, g);
  if (g.report) drawReport(ctx, g, g.report, hudBottom);
  if (g.state === 'over' && g.diedAt !== null) drawDeath(ctx, g, g.time - g.diedAt);
  if (g.paused) {
    ctx.fillStyle = PANEL;
    ctx.fillRect(0, 0, g.W, g.H);
    ctx.textAlign = 'center';
    text(ctx, 'Paused', g.W / 2, g.H / 2 - 20, 56, '#fff');
    text(ctx, 'Tap to resume', g.W / 2, g.H / 2 + 30, 24, '#c4b5fd');
  }
}

/** The player died: the field turns half red, then the message pops in and pulses. */
function drawDeath(ctx: Ctx, g: Game, age: number) {
  ctx.fillStyle = `rgba(185, 28, 28, ${0.5 * Math.min(1, age / 0.6)})`;
  ctx.fillRect(0, 0, g.W, g.H);
  const t = age - 0.35; // the message follows the red in
  if (t <= 0) return;
  const msg = 'The monsters killed you!';
  ctx.save();
  // fades out as the game-over menu comes in over it
  ctx.globalAlpha = Math.max(0, Math.min(fadeIn(t), 1 - (age - DEATH_DELAY) / 0.3));
  ctx.translate(g.W / 2, g.H * 0.42);
  // one line at 52, smaller on a narrow phone (room for the pop and the pulse)
  ctx.font = font(52, 800);
  const fit = Math.min(1, (g.W - 48) / 1.08 / ctx.measureText(msg).width);
  const s = fit * pop(t) * (1 + Math.sin(t * 5) * 0.02 * Math.min(1, t));
  ctx.scale(s, s);
  ctx.textAlign = 'center';
  text(ctx, msg, 0, 0, 52, '#fff');
  ctx.restore();
}

/** the dark see-through fill behind overlays (pause, badges, results) */
const PANEL = 'rgba(10,5,25,0.6)';
/** 0 → 1 over the first quarter second of something's life */
const fadeIn = (age: number) => Math.min(1, Math.max(0, age * 4));
/** a title's scale: a short pop when it appears, then 1 */
const pop = (age: number) => 1 + Math.max(0, 0.25 - age) * 1.5;

const font = (size: number, weight: number) => `${weight} ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;

function text(ctx: Ctx, s: string, x: number, y: number, size: number, color: string, weight = 800) {
  ctx.font = font(size, weight);
  ctx.lineWidth = size / 6;
  ctx.strokeStyle = 'rgba(15,8,30,0.85)';
  ctx.strokeText(s, x, y);
  ctx.fillStyle = color;
  ctx.fillText(s, x, y);
}

function drawBackground(ctx: Ctx, g: Game) {
  const grd = ctx.createLinearGradient(0, 0, 0, g.H);
  grd.addColorStop(0, '#24133f');
  grd.addColorStop(0.18, '#1f3b3a');
  grd.addColorStop(0.6, '#2b5d34');
  grd.addColorStop(1, '#3a7a3c');
  ctx.fillStyle = grd;
  ctx.fillRect(-20, -20, g.W + 40, g.H + 40);

  // perspective lane lines converging to the horizon
  ctx.strokeStyle = 'rgba(255,255,255,0.04)';
  ctx.lineWidth = 2;
  for (let i = -4; i <= 4; i++) {
    ctx.beginPath();
    ctx.moveTo(g.W / 2 + i * g.W * 0.07, 0);
    ctx.lineTo(g.W / 2 + i * g.W * 0.25, g.H);
    ctx.stroke();
  }

  for (const d of decor) {
    const y = d.fy * g.H;
    const s = persp(y) * d.w;
    const x = d.fx * g.W;
    ctx.strokeStyle = `hsl(${d.hue} 45% ${22 + d.fy * 14}%)`;
    ctx.lineWidth = 2.5 * s;
    ctx.beginPath();
    for (let j = -1; j <= 1; j++) {
      ctx.moveTo(x + j * 5 * s, y);
      ctx.quadraticCurveTo(x + j * 6 * s, y - 8 * s, x + j * 9 * s, y - 16 * s);
    }
    ctx.stroke();
  }

  // danger zone where monsters attack
  const dz = ctx.createLinearGradient(0, ATTACK_Y - 30, 0, g.H);
  dz.addColorStop(0, 'rgba(120,20,20,0)');
  dz.addColorStop(1, 'rgba(120,20,20,0.28)');
  ctx.fillStyle = dz;
  ctx.fillRect(0, ATTACK_Y - 30, g.W, g.H);
  ctx.setLineDash([10, 12]);
  ctx.strokeStyle = 'rgba(255,120,120,0.25)';
  ctx.beginPath();
  ctx.moveTo(0, ATTACK_Y - 10);
  ctx.lineTo(g.W, ATTACK_Y - 10);
  ctx.stroke();
  ctx.setLineDash([]);
}

/** Monsters emerge from the mist at the top of the screen. */
function drawFog(ctx: Ctx, g: Game) {
  const f = ctx.createLinearGradient(0, 0, 0, 140);
  f.addColorStop(0, 'rgba(36,19,63,0.95)');
  f.addColorStop(1, 'rgba(36,19,63,0)');
  ctx.fillStyle = f;
  ctx.fillRect(-20, -20, g.W + 40, 160);
}

function drawLinkedEdge(ctx: Ctx, g: Game) {
  const edge = g.partner!.edge;
  const pulse = 0.35 + 0.15 * Math.sin(g.time * 3);
  ctx.save();
  const thick = 26;
  let grd: CanvasGradient;
  if (edge === 'top') {
    grd = ctx.createLinearGradient(0, 0, 0, thick);
    grd.addColorStop(0, `rgba(125,211,252,${pulse})`);
    grd.addColorStop(1, 'rgba(125,211,252,0)');
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, g.W, thick);
  } else {
    const x0 = edge === 'left' ? 0 : g.W;
    grd = ctx.createLinearGradient(x0, 0, edge === 'left' ? thick : g.W - thick, 0);
    grd.addColorStop(0, `rgba(125,211,252,${pulse})`);
    grd.addColorStop(1, 'rgba(125,211,252,0)');
    ctx.fillStyle = grd;
    ctx.fillRect(edge === 'left' ? 0 : g.W - thick, 0, thick, g.H);
  }
  ctx.restore();
}

function drawMonster(ctx: Ctx, m: Monster, g: Game) {
  const s = persp(m.y);
  const r = m.radius * s;
  const t = g.time;
  const bob = Math.sin(t * (m.attacking ? 16 : 7) + m.phase);
  let sx = 1 + bob * 0.07;
  let sy = 1 - bob * 0.07;
  const lift = m.lift ?? 0;
  if (m.kind === 'jumper' && !m.attacking && m.hop) {
    // squash down just before take-off, stretch tall in the air
    const crouch = Math.max(0, (m.hop.t - (HOP.ground - 0.25)) / 0.25);
    const s2 = lift > 0 ? -0.12 : m.hop.t < HOP.ground ? crouch * 0.16 : 0;
    sx = 1 + s2;
    sy = 1 - s2;
  }

  ctx.save();
  ctx.translate(m.x, m.y);

  // shadow: stays on the ground and shrinks while a jumper is up in the air
  const up = Math.min(1, lift / (HOP.height * s || 1));
  ctx.fillStyle = `rgba(0,0,0,${0.25 - up * 0.1})`;
  ctx.beginPath();
  ctx.ellipse(0, r * 0.95, r * 0.9 * (1 - up * 0.35), r * 0.25 * (1 - up * 0.35), 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.translate(0, -lift);

  const light = m.hitFlash > 0 ? 95 : 58;
  const body = `hsl(${m.hue} 70% ${light}%)`;
  const dark = `hsl(${m.hue} 60% ${m.hitFlash > 0 ? 85 : 32}%)`;

  // feet
  ctx.fillStyle = dark;
  const step = m.kind === 'jumper' && !m.attacking ? 0 : Math.sin(t * (m.kind === 'fast' ? 18 : 10) + m.phase) * r * 0.12;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(side * r * 0.45, r * 0.8 + (side > 0 ? step : -step), r * 0.25, r * 0.16, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // horns / ears by kind
  ctx.fillStyle = dark;
  if (m.kind === 'blob') {
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * r * 0.35, -r * 0.75);
      ctx.lineTo(side * r * 0.6, -r * 1.25);
      ctx.lineTo(side * r * 0.7, -r * 0.6);
      ctx.fill();
    }
  } else if (m.kind === 'fast') {
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * r * 0.2, -r * 0.8);
      ctx.lineTo(side * r * 1.05, -r * 1.15);
      ctx.lineTo(side * r * 0.75, -r * 0.45);
      ctx.fill();
    }
  } else if (m.kind === 'jumper') {
    // long ears that trail back while it's in the air
    const sweep = lift > 0 ? 0.35 : 0.1;
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(side * r * 0.35, -r * 0.7);
      ctx.rotate(side * sweep);
      ctx.beginPath();
      ctx.ellipse(0, -r * 0.55, r * 0.17, r * 0.6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  } else {
    ctx.beginPath();
    for (let i = -2; i <= 2; i++) {
      ctx.moveTo(i * r * 0.3 - r * 0.12, -r * 0.85);
      ctx.lineTo(i * r * 0.3, -r * 1.2);
      ctx.lineTo(i * r * 0.3 + r * 0.12, -r * 0.85);
    }
    ctx.fill();
  }

  // body
  const grd = ctx.createRadialGradient(-r * 0.3, -r * 0.4, r * 0.1, 0, 0, r * 1.1);
  grd.addColorStop(0, `hsl(${m.hue} 80% ${Math.min(95, light + 18)}%)`);
  grd.addColorStop(1, body);
  ctx.fillStyle = grd;
  ctx.strokeStyle = dark;
  ctx.lineWidth = Math.max(1.5, r * 0.08);
  ctx.beginPath();
  ctx.ellipse(0, 0, r * sx, r * sy, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  if (m.kind === 'tank') {
    ctx.strokeStyle = `hsla(${m.hue} 40% 20% / 0.5)`;
    ctx.lineWidth = r * 0.07;
    for (const yy of [0.25, 0.5]) {
      ctx.beginPath();
      ctx.ellipse(0, r * yy, r * 0.85, r * 0.3, 0, 0.15, Math.PI - 0.15);
      ctx.stroke();
    }
  }

  // eyes look at the player
  const dx = g.playerX - m.x;
  const dy = g.playerY - m.y;
  const dl = Math.hypot(dx, dy) || 1;
  const eyes = m.kind === 'fast' ? [0] : [-1, 1];
  for (const side of eyes) {
    const ex = side * r * 0.33;
    const ey = -r * 0.2;
    const er = r * (m.kind === 'fast' ? 0.34 : 0.24);
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(ex, ey, er, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1a1028';
    ctx.beginPath();
    ctx.arc(ex + (dx / dl) * er * 0.45, ey + (dy / dl) * er * 0.45, er * 0.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // mouth: chomping when attacking
  const open = m.attacking ? 0.15 + 0.2 * (0.5 + 0.5 * Math.sin(t * 18 + m.phase)) : 0.08;
  ctx.fillStyle = '#3b0d1e';
  ctx.beginPath();
  ctx.ellipse(0, r * 0.35, r * 0.4, r * open * 1.6, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fff';
  for (const tx of [-0.2, 0.2]) {
    ctx.beginPath();
    ctx.moveTo(r * (tx - 0.08), r * (0.35 - open * 1.2));
    ctx.lineTo(r * tx, r * (0.35 - open * 1.2 + 0.14));
    ctx.lineTo(r * (tx + 0.08), r * (0.35 - open * 1.2));
    ctx.fill();
  }

  if (m.maxHp > 1) {
    const w = r * 1.4;
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(-w / 2, -r * 1.45, w, 6);
    ctx.fillStyle = '#f87171';
    ctx.fillRect(-w / 2, -r * 1.45, (w * m.hp) / m.maxHp, 6);
  }
  ctx.restore();
}

function drawPlayer(ctx: Ctx, g: Game) {
  const x = g.playerX;
  const y = g.playerY;
  if (g.invuln > 0 && Math.floor(g.time * 10) % 2 === 0) return;

  if (g.multiArmed) {
    const r = 70 + Math.sin(g.time * 8) * 6;
    const grd = ctx.createRadialGradient(x, y, 10, x, y, r);
    grd.addColorStop(0, 'rgba(251,191,36,0.55)');
    grd.addColorStop(1, 'rgba(251,191,36,0)');
    ctx.fillStyle = grd;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // aim preview from the hand (a swipe in progress, or the mouse pointer)
  const aim = g.aim;
  if (aim && Math.hypot(aim.dx, aim.dy) > 12 && g.active) {
    const a = Math.atan2(aim.dy, aim.dx);
    const h = g.hand(a, 1);
    const spreads = g.multiArmed ? [-0.5, -0.25, 0, 0.25, 0.5] : [0];
    ctx.setLineDash([8, 10]);
    ctx.lineWidth = 3;
    ctx.strokeStyle = g.multiArmed ? 'rgba(251,191,36,0.5)' : 'rgba(255,255,255,0.4)';
    for (const s of spreads) {
      ctx.beginPath();
      ctx.moveTo(h.x, h.y);
      ctx.lineTo(h.x + Math.cos(a + s) * 220, h.y + Math.sin(a + s) * 220);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    if (g.keys.charging) {
      // Space held: a solid line to where the dart would stop (distance ≈ speed / drag)
      const c = g.keys.charge;
      const reach = chargedSpeed(c) / DART.drag;
      const ex = h.x + Math.cos(a) * reach;
      const ey = h.y + Math.sin(a) * reach;
      ctx.lineCap = 'round';
      ctx.lineWidth = 6;
      ctx.strokeStyle = `hsla(${50 - c * 45}, 95%, 60%, 0.85)`;
      ctx.beginPath();
      ctx.moveTo(h.x, h.y);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.lineCap = 'butt';
      ctx.fillStyle = ctx.strokeStyle;
      ctx.beginPath();
      ctx.arc(ex, ey, 7, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const drawn = drawSkin(
    ctx,
    g.skin,
    {
      x,
      y,
      armAngle: g.armAngle,
      armExtend: g.armExtend,
      // lean into each throw, breathe while idle, shake when hurt
      lean: bodyLean(g.throwAnim, g.armAngle),
      breathe: bodyBreathe(g.time),
      shakeX: g.hurtFlash > 0.2 ? (Math.random() - 0.5) * 4 * g.hurtFlash : 0,
      holdingDart: g.reload <= 0 && g.active,
    },
    g.dpr * g.scale,
  );
  if (!drawn) {
    // images still loading
    ctx.fillStyle = '#2563eb';
    ctx.beginPath();
    ctx.ellipse(x, y, 32, 40, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Draws the HUD; returns its bottom edge on the left (health bar, partner line, badges). */
function drawHud(ctx: Ctx, g: Game): number {
  const top = g.safeTop + 18;
  ctx.textBaseline = 'middle';

  // lives
  ctx.textAlign = 'left';
  for (let i = 0; i < LIVES; i++) {
    text(ctx, '♥', 20 + i * 34, top + 16, 32, i < g.lives ? '#f43f5e' : 'rgba(255,255,255,0.18)');
  }
  // health bar
  const bw = Math.min(240, g.W * 0.42);
  const by = top + 42;
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  roundRect(ctx, 18, by, bw, 18, 9);
  ctx.fill();
  const h = Math.max(0, g.health) / 100;
  ctx.fillStyle = h > 0.5 ? '#4ade80' : h > 0.25 ? '#facc15' : '#ef4444';
  if (h > 0) {
    roundRect(ctx, 18, by, Math.max(18, bw * h), 18, 9);
    ctx.fill();
  }
  text(ctx, `${Math.ceil(Math.max(0, g.health))}%`, 26, by + 10, 14, '#fff', 700);

  let below = by + 30;
  if (g.partner) {
    const p = g.partnerStats;
    const s = p.over ? 'P2  out' : `P2  ${'♥'.repeat(Math.max(0, p.lives))}  ${p.health}%  ·  ${p.score}`;
    text(ctx, s, 18, by + 40, 18, '#7dd3fc', 700);
    below = by + 58;
  }
  const hudBottom = drawBadges(ctx, g, g.badges, 18, below);

  // score / wave / best
  ctx.textAlign = 'right';
  text(ctx, `${Math.floor(g.score)}`, g.W - 18, top + 16, 34, '#fff');
  text(ctx, `Wave ${Math.max(1, g.wave)}`, g.W - 18, top + 48, 18, '#c4b5fd', 700);
  text(ctx, `Best ${Math.floor(g.best)}`, g.W - 18, top + 70, 15, '#fde68a', 700);
  return hudBottom;
}

function drawBanner(ctx: Ctx, g: Game) {
  const b = g.banner!;
  const age = b.max - b.life;
  ctx.globalAlpha = Math.min(fadeIn(age), b.life * 2);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  text(ctx, b.text, g.W / 2, g.H * 0.38, 58 * pop(age), '#fff');
  if (b.sub) text(ctx, b.sub, g.W / 2, g.H * 0.38 + 52, 24, '#c4b5fd', 700);
  if (g.state === 'intermission' && g.intermissionLeft > 0) {
    text(ctx, `${Math.ceil(g.intermissionLeft)}`, g.W / 2, g.H * 0.38 + 110, 40, '#fde68a');
  }
  ctx.globalAlpha = 1;
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** Path2D per SVG icon, built once. */
const iconPaths = new Map<string, Path2D>();
function iconPath(d: string): Path2D {
  let p = iconPaths.get(d);
  if (!p) iconPaths.set(d, (p = new Path2D(d)));
  return p;
}

/** Draws a 24×24 stroked SVG icon at (x, y), `size` units wide. */
function drawIcon(ctx: Ctx, d: string, x: number, y: number, size: number, color: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke(iconPath(d));
  ctx.restore();
}

/** What's active this game: the wave-8 enhancement and every shop upgrade, one pill each. Returns the bottom edge. */
function drawBadges(ctx: Ctx, g: Game, badges: Badge[], x0: number, y: number): number {
  if (!badges.length) return y;
  const h = 24;
  const maxX = g.W * 0.62; // wrap before the score column
  let x = x0;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = font(13, 700); // drawIcon saves and restores, so this holds for every pill
  for (const b of badges) {
    const w = 8 + 16 + 4 + ctx.measureText(b.label).width + 8;
    if (x + w > maxX && x > x0) {
      x = x0;
      y += h + 6;
    }
    ctx.fillStyle = PANEL;
    roundRect(ctx, x, y, w, h, h / 2);
    ctx.fill();
    ctx.strokeStyle = b.color;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    drawIcon(ctx, b.icon, x + 7, y + 4, 16, b.color);
    ctx.fillStyle = b.color;
    ctx.fillText(b.label, x + 28, y + h / 2 + 1);
    x += w + 6;
  }
  return y + h;
}

/** Exploding dart: a fast ring out to the damage radius, with the kill zone filled. */
function drawBlast(ctx: Ctx, b: Blast) {
  const t = 1 - b.life / BLAST_LIFE; // 0 → 1
  ctx.save();
  ctx.globalAlpha = Math.max(0, 1 - t * t); // holds, then fades at the end
  const core = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.kill);
  core.addColorStop(0, `rgba(255,237,213,${0.9 * (1 - t)})`);
  core.addColorStop(0.5, 'rgba(251,146,60,0.6)');
  core.addColorStop(1, 'rgba(234,88,12,0.15)');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(b.x, b.y, b.kill * Math.min(1, t * 2.5), 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#fb923c';
  ctx.lineWidth = 6 * (1 - t) + 2;
  ctx.beginPath();
  ctx.arc(b.x, b.y, b.kill + (b.damage - b.kill) * t, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

/** Slow time: a violet tint with a soft vignette, fading out over the last second. */
function drawSlowTime(ctx: Ctx, g: Game) {
  const a = Math.min(1, g.slowLeft);
  ctx.save();
  const grd = ctx.createRadialGradient(g.W / 2, g.H / 2, g.H * 0.2, g.W / 2, g.H / 2, g.H * 0.75);
  grd.addColorStop(0, `rgba(167,139,250,${0.06 * a})`);
  grd.addColorStop(1, `rgba(109,40,217,${0.32 * a})`);
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, g.W, g.H);
  ctx.restore();
}

/** The dart on a dart coin; style.css's .coin uses this path too (in its data URL). */
const COIN_DART = 'M6 18 16 8M13 7.5h3.5V11M6 18l-1 1M8 14.5l-2.5-.5M9.5 16l.5 2.5';

/** A gold dart coin, like the one in the menus. */
function drawCoin(ctx: Ctx, x: number, y: number, r: number) {
  ctx.save();
  const grd = ctx.createRadialGradient(x - r * 0.3, y - r * 0.4, r * 0.1, x, y, r);
  grd.addColorStop(0, '#fef08a');
  grd.addColorStop(0.45, '#facc15');
  grd.addColorStop(1, '#ca8a04');
  ctx.fillStyle = grd;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = r * 0.14;
  ctx.strokeStyle = '#a16207';
  ctx.stroke();
  // the dart: the same path as the CSS coin's (style.css .coin), on a 24 grid at 72%
  const k = (r * 2 * 0.72) / 24;
  ctx.translate(x - 12 * k, y - 12 * k);
  ctx.scale(k, k);
  ctx.strokeStyle = '#78350f';
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.stroke(iconPath(COIN_DART));
  ctx.restore();
}

/** Wave results: a panel whose lines slide in one at a time; the coins count up. */
function drawReport(ctx: Ctx, g: Game, r: WaveReport, hudBottom: number) {
  const t = g.time - r.start;
  const fadeOut = r.end === null ? 1 : Math.min(1, (r.end - g.time) / 0.4);
  const half = Math.min(190, g.W / 2 - 22);
  const cx = g.W / 2;
  const rowH = (l: WaveReport['lines'][number]) => (l.detail ? 62 : 44);
  const top = Math.max(g.H * 0.2, hudBottom + 30); // below the HUD badges, however many rows
  const height = 84 + r.lines.reduce((s, l) => s + rowH(l), 0) + 40; // + the hint row
  r.panelBottom = top - 14 + height;

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(fadeIn(t), fadeOut));
  ctx.fillStyle = PANEL;
  roundRect(ctx, cx - half - 14, top - 14, (half + 14) * 2, height, 22);
  ctx.fill();
  ctx.strokeStyle = 'rgba(250,204,21,0.35)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  text(ctx, r.title, cx, top + 30, 40 * pop(t), '#fff');

  let y = top + 84;
  for (const l of r.lines) {
    const age = t - l.at;
    if (age >= 0) {
      const shown = fadeIn(age);
      ctx.globalAlpha = shown * Math.max(0, fadeOut);
      const slide = (1 - shown) * 24; // slides in from the right
      const left = cx - half + slide;
      const right = cx + half + slide;
      const unlock = l.kind === 'unlock';
      ctx.textAlign = 'left';
      text(ctx, l.label, left, y, unlock ? 24 : 21, l.color, unlock ? 800 : 700);
      if (l.detail) text(ctx, l.detail, left, y + 24, 15, '#c4b5fd', 600);
      ctx.textAlign = 'right';
      if (l.kind === 'coins') {
        const p = Math.min(1, age / COIN_COUNT_TIME);
        const eased = 1 - (1 - p) ** 3;
        const size = 30 * (p >= 1 ? 1 + Math.max(0, 0.2 - (age - COIN_COUNT_TIME)) : 1);
        const label = `+${formatNumber(Math.round(l.coins * eased))}`;
        text(ctx, label, right, y, size, '#facc15');
        ctx.font = font(size, 800);
        drawCoin(ctx, right - ctx.measureText(label).width - 18, y, 13);
      } else if (l.kind === 'stat') {
        text(ctx, l.value, right, y, 24, l.color);
      }
    }
    y += rowH(l);
  }
  // the hint row: what a tap does now
  ctx.globalAlpha = Math.max(0, Math.min(fadeIn(t), fadeOut)) * 0.85; // with the panel
  ctx.textAlign = 'center';
  const done = resultsDone(r);
  const hint = !done ? 'Tap for the next result' : r.end !== null ? `Continuing in ${Math.max(1, Math.ceil(r.end - g.time))}…` : '';
  if (hint) text(ctx, hint, cx, y + 4, 15, '#c4b5fd', 600);
  ctx.restore();
}

