import { ATTACK_Y, DART, LIVES } from './constants.ts';
import { persp, type Game } from './Game.ts';
import type { Dart, Monster } from './types.ts';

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

  if (g.hurtFlash > 0) {
    const grd = ctx.createLinearGradient(0, g.H, 0, g.H - 400);
    grd.addColorStop(0, `rgba(220,38,38,${0.45 * g.hurtFlash})`);
    grd.addColorStop(1, 'rgba(220,38,38,0)');
    ctx.fillStyle = grd;
    ctx.fillRect(0, g.H - 400, g.W, 400);
  }

  ctx.setTransform(k, 0, 0, k, 0, 0);
  if (g.state !== 'idle') drawHud(ctx, g);
  if (g.banner) drawBanner(ctx, g);
  if (g.paused) {
    ctx.fillStyle = 'rgba(10,5,25,0.6)';
    ctx.fillRect(0, 0, g.W, g.H);
    ctx.textAlign = 'center';
    text(ctx, 'Paused', g.W / 2, g.H / 2 - 20, 56, '#fff');
    text(ctx, 'Tap to resume', g.W / 2, g.H / 2 + 30, 24, '#c4b5fd');
  }
}

function text(ctx: Ctx, s: string, x: number, y: number, size: number, color: string, weight = 800) {
  ctx.font = `${weight} ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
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
  const sx = 1 + bob * 0.07;
  const sy = 1 - bob * 0.07;

  ctx.save();
  ctx.translate(m.x, m.y);

  // shadow
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath();
  ctx.ellipse(0, r * 0.95, r * 0.9, r * 0.25, 0, 0, Math.PI * 2);
  ctx.fill();

  const light = m.hitFlash > 0 ? 95 : 58;
  const body = `hsl(${m.hue} 70% ${light}%)`;
  const dark = `hsl(${m.hue} 60% ${m.hitFlash > 0 ? 85 : 32}%)`;

  // feet
  ctx.fillStyle = dark;
  const step = Math.sin(t * (m.kind === 'fast' ? 18 : 10) + m.phase) * r * 0.12;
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

function drawDart(ctx: Ctx, d: Dart) {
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

  // aim preview from the hand
  const aim = g.input.aim;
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
  }

  const def = g.skin.def;
  const k = g.dpr * g.scale;
  const body = g.skin.bitmap('body', k);
  const arm = g.skin.bitmap('arm', k);
  const bw = def.body.w * def.scale;
  const bh = def.body.h * def.scale;
  const feetY = y + (def.body.h - def.body.anchorY) * def.scale - 8;

  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(x, feetY, bw * 0.4, 11, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  // hurt shake, idle breathing and a lean into each throw
  if (g.hurtFlash > 0.2) ctx.translate((Math.random() - 0.5) * 4 * g.hurtFlash, 0);
  const lean = g.throwAnim * Math.cos(g.armAngle) * 0.12;
  const breathe = 1 + Math.sin(g.time * 2.4) * 0.015;
  ctx.translate(x, feetY);
  ctx.rotate(lean);
  ctx.scale(1 / breathe, breathe);
  ctx.translate(-x, -feetY);

  if (body && arm) {
    ctx.drawImage(body, x - def.body.anchorX * def.scale, y - def.body.anchorY * def.scale, bw, bh);
    if (g.reload <= 0 && g.active) {
      const h = g.hand();
      const a = g.armAngle;
      drawDart(ctx, {
        x: h.x + Math.cos(a) * 20, y: h.y + Math.sin(a) * 20, px: 0, py: 0, vx: 0, vy: 0,
        owner: 'me', angle: a, dropped: 0,
      });
    }
    const s = g.shoulder;
    const ext = (g.armExtend - 1) * (def.arm.handX - def.arm.pivotX) * def.scale;
    ctx.translate(s.x, s.y);
    ctx.rotate(g.armAngle);
    ctx.drawImage(arm, ext - def.arm.pivotX * def.scale, -def.arm.pivotY * def.scale, def.arm.w * def.scale, def.arm.h * def.scale);
  } else {
    // images still loading
    ctx.fillStyle = '#2563eb';
    ctx.beginPath();
    ctx.ellipse(x, y, 32, 40, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawHud(ctx: Ctx, g: Game) {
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

  if (g.partner) {
    const p = g.partnerStats;
    const s = p.over ? 'P2  out' : `P2  ${'♥'.repeat(Math.max(0, p.lives))}  ${p.health}%  ·  ${p.score}`;
    text(ctx, s, 18, by + 40, 18, '#7dd3fc', 700);
  }

  // score / wave / best
  ctx.textAlign = 'right';
  text(ctx, `${Math.floor(g.score)}`, g.W - 18, top + 16, 34, '#fff');
  text(ctx, `Wave ${Math.max(1, g.wave)}`, g.W - 18, top + 48, 18, '#c4b5fd', 700);
  text(ctx, `Best ${Math.floor(g.best)}`, g.W - 18, top + 70, 15, '#fde68a', 700);
}

function drawBanner(ctx: Ctx, g: Game) {
  const b = g.banner!;
  const age = b.max - b.life;
  const a = Math.min(1, age * 4, b.life * 2);
  ctx.globalAlpha = a;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const pop = 1 + Math.max(0, 0.25 - age) * 1.5;
  text(ctx, b.text, g.W / 2, g.H * 0.38, 58 * pop, '#fff');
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
