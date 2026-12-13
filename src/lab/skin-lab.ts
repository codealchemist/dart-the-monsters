/**
 * Skin Lab (dev only): calibrate a player skin's points and scale against the
 * real in-game drawing code, then save it straight into src/assets/skins (the
 * game picks it up by itself). Open /skin-lab.html on the dev server.
 */
import './skin-lab.css';
import { PLAYER_Y_FROM_BOTTOM } from '../game/constants.ts';
import { drawDart } from '../game/draw-dart.ts';
import { DEFAULT_Z, drawSkin, skinHand, skinShoulder } from '../game/skins/draw.ts';
// not skins/index.ts: the lab must not reload when Save writes new skin files
import { LoadedSkin } from '../game/skins/loaded.ts';
import { SKIN_ID_RE, SKIN_NAME_MAX, type SkinManifest } from '../../shared/skin-manifest.ts';
import type { SkinDef } from '../game/skins/types.ts';
import { detectPieces, extract, hasOpaqueBorder, removeBackground, type Box, type Detection, type Img } from './sheet.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

interface Part {
  url: string;
  /** file extension for the generated import path */
  ext: string;
  img: HTMLImageElement;
  w: number;
  h: number;
  /** opaque-pixel bounds, for guesses and warnings */
  bbox: { x: number; y: number; w: number; h: number };
}

type Pt = { x: number; y: number };

const state = {
  body: null as Part | null,
  arm: null as Part | null,
  anchor: { x: 0, y: 0 } as Pt,
  shoulder: { x: 0, y: 0 } as Pt,
  pivot: { x: 0, y: 0 } as Pt,
  handX: 0,
  scale: 0.5,
  restDeg: -43,
  zBody: 0 as number,
  zArm: 1 as number,
  /** the pieces were cut from the sheet loaded in this session */
  fromSheet: false,
  bodyMode: 'anchor' as 'anchor' | 'shoulder',
  armMode: 'pivot' as 'pivot' | 'hand',
};

let skin: LoadedSkin | null = null;

// ------------------------------------------------------------------ loading

function extOf(name: string, type: string): string {
  const m = name.match(/\.(png|webp|svg|jpe?g)$/i);
  if (m) return m[1].toLowerCase().replace('jpeg', 'jpg');
  if (type.includes('svg')) return 'svg';
  if (type.includes('webp')) return 'webp';
  if (type.includes('jpeg')) return 'jpg';
  return 'png';
}

function opaqueBounds(img: HTMLImageElement, w: number, h: number) {
  const c = document.createElement('canvas');
  const k = Math.min(1, 512 / Math.max(w, h)); // sample at ≤512px, it's only a guess
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  const cx = c.getContext('2d', { willReadFrequently: true })!;
  cx.drawImage(img, 0, 0, c.width, c.height);
  const { data } = cx.getImageData(0, 0, c.width, c.height);
  let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
  for (let y = 0; y < c.height; y++)
    for (let x = 0; x < c.width; x++)
      if (data[(y * c.width + x) * 4 + 3] > 24) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0) return { x: 0, y: 0, w, h };
  return { x: x0 / k, y: y0 / k, w: (x1 - x0 + 1) / k, h: (y1 - y0 + 1) / k };
}

async function loadPart(url: string, ext: string): Promise<Part> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (!w || !h) throw new Error('That image has no size. SVGs need width and height attributes.');
  return { url, ext, img, w, h, bbox: opaqueBounds(img, w, h) };
}

/** Starting guesses from the visible pixels, so a fresh image works right away. */
function guessBody(p: Part) {
  const b = p.bbox;
  state.anchor = { x: b.x + b.w * 0.5, y: b.y + b.h * 0.58 };
  state.shoulder = { x: b.x + b.w * 0.68, y: b.y + b.h * 0.47 };
  state.scale = +(105 / b.w).toFixed(3); // about as wide as the built-in skins
}

function guessArm(p: Part) {
  const b = p.bbox;
  state.pivot = { x: b.x + b.w * 0.12, y: b.y + b.h * 0.5 };
  state.handX = b.x + b.w * 0.82;
}

/**
 * Loads one piece. `points`: 'auto' keeps the calibration when the new image is
 * the same picture at another size, otherwise guesses; 'fresh' always guesses;
 * 'keep' always rescales the existing points.
 */
async function loadBlob(part: 'body' | 'arm', blob: Blob, name: string, points: 'auto' | 'fresh' | 'keep' = 'auto') {
  const loaded = await loadPart(URL.createObjectURL(blob), extOf(name, blob.type));
  const prev = state[part];
  state[part] = loaded;
  $(`name-${part}`).textContent = `${name} · ${loaded.w}×${loaded.h}`;
  const sameShape = prev && Math.abs(prev.w / prev.h - loaded.w / loaded.h) < 0.02;
  if (prev && (points === 'keep' || (points === 'auto' && sameShape))) {
    // same picture at another size (e.g. shrunk for the web): keep the calibration
    const f = loaded.w / prev.w;
    if (part === 'body') {
      state.anchor = { x: state.anchor.x * f, y: state.anchor.y * f };
      state.shoulder = { x: state.shoulder.x * f, y: state.shoulder.y * f };
      state.scale /= f;
    } else {
      state.pivot = { x: state.pivot.x * f, y: state.pivot.y * f };
      state.handX *= f;
    }
  } else if (part === 'body') guessBody(loaded);
  else guessArm(loaded);
  $<HTMLSelectElement>('existing').value = '';
}

async function setFile(part: 'body' | 'arm', file: File) {
  try {
    await loadBlob(part, file, file.name);
    state.fromSheet = false;
    rebuild();
  } catch (e) {
    $('warnings').textContent = (e as Error).message;
  }
}

interface SavedSkin {
  id: string;
  manifest: SkinManifest;
  version: number;
}
let saved: SavedSkin[] = [];

const savedUrl = (s: SavedSkin, file: string) => `/src/assets/skins/${s.id}/${file}?rev=${s.version}`;

function defFromSaved(s: SavedSkin): SkinDef {
  const { file: bf, ...body } = s.manifest.body;
  const { file: af, ...arm } = s.manifest.arm;
  return { id: s.id, name: s.manifest.name, body: { ...body, src: savedUrl(s, bf) }, arm: { ...arm, src: savedUrl(s, af) }, scale: s.manifest.scale, restAngle: s.manifest.restAngle };
}

/** Skins on disk, from the dev server (not the bundled list, which is stale after a save). */
async function refreshSaved(select?: string) {
  const res = await fetch('/__skin-lab/skins');
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Could not list the skins.');
  saved = await res.json();
  const sel = $<HTMLSelectElement>('existing');
  const keep = select ?? sel.value;
  sel.replaceChildren(new Option('— new skin —', ''), ...saved.map((s) => new Option(`${s.manifest.name} (${s.id})`, s.id)));
  sel.value = saved.some((s) => s.id === keep) ? keep : '';
}

async function loadExisting(s: SavedSkin) {
  const def = defFromSaved(s);
  const ext = (f: string) => f.split('.').pop()!;
  const [body, arm] = await Promise.all([loadPart(def.body.src, ext(s.manifest.body.file)), loadPart(def.arm.src, ext(s.manifest.arm.file))]);
  state.fromSheet = false;
  state.body = body;
  state.arm = arm;
  // existing points are in the def's own pixel space, which can differ from the image's
  const kb = body.w / def.body.w;
  const ka = arm.w / def.arm.w;
  state.anchor = { x: def.body.anchorX * kb, y: def.body.anchorY * kb };
  state.shoulder = { x: def.body.shoulderX * kb, y: def.body.shoulderY * kb };
  state.pivot = { x: def.arm.pivotX * ka, y: def.arm.pivotY * ka };
  state.handX = def.arm.handX * ka;
  state.scale = def.scale / kb;
  state.restDeg = Math.round((def.restAngle * 180) / Math.PI);
  state.zBody = def.body.z ?? DEFAULT_Z.body;
  state.zArm = def.arm.z ?? DEFAULT_Z.arm;
  $('name-body').textContent = `${def.id} body · ${body.w}×${body.h}`;
  $('name-arm').textContent = `${def.id} arm · ${arm.w}×${arm.h}`;
  $<HTMLInputElement>('skin-id').value = def.id; // edit in place; Save asks before replacing
  $<HTMLInputElement>('skin-name').value = def.name;
  rebuild();
}

// ------------------------------------------------------------------ model → views

function currentDef(): SkinDef | null {
  const { body, arm } = state;
  if (!body || !arm) return null;
  return {
    id: 'lab',
    name: 'Lab',
    body: { src: body.url, w: body.w, h: body.h, anchorX: state.anchor.x, anchorY: state.anchor.y, shoulderX: state.shoulder.x, shoulderY: state.shoulder.y, z: state.zBody },
    arm: { src: arm.url, w: arm.w, h: arm.h, pivotX: state.pivot.x, pivotY: state.pivot.y, handX: state.handX, z: state.zArm },
    scale: state.scale,
    restAngle: (state.restDeg * Math.PI) / 180,
  };
}

/** Recreate the drawable skin (new images or scale) and refresh every view. */
function rebuild() {
  const def = currentDef();
  skin = def ? new LoadedSkin(def) : null;
  refresh();
}

/** Points moved: LoadedSkin reads them from its def, so just update in place. */
function refresh() {
  if (skin) {
    const def = currentDef()!;
    Object.assign(skin.def.body, def.body);
    Object.assign(skin.def.arm, def.arm);
    skin.def.restAngle = def.restAngle;
    if (skin.def.scale !== def.scale) skin = new LoadedSkin(def); // bitmaps are sized by scale
  }
  syncInputs();
  drawEditor('body');
  drawEditor('arm');
  updateWarnings();
  updateOutput();
}

function syncInputs() {
  const set = (id: string, v: number, digits = 0) => {
    const el = $<HTMLInputElement>(id);
    if (document.activeElement !== el) el.value = v.toFixed(digits);
  };
  set('anchor-x', state.anchor.x);
  set('anchor-y', state.anchor.y);
  set('shoulder-x', state.shoulder.x);
  set('shoulder-y', state.shoulder.y);
  set('pivot-x', state.pivot.x);
  set('pivot-y', state.pivot.y);
  set('hand-x', state.handX);
  set('scale', state.scale, 3);
  set('scale-n', state.scale, 3);
  set('rest', state.restDeg);
  set('rest-n', state.restDeg);
  set('z-body', state.zBody);
  set('z-arm', state.zArm);
  const b = state.body;
  $('size-hint').textContent = b
    ? `Body is ${Math.round(b.bbox.w * state.scale)} × ${Math.round(b.bbox.h * state.scale)} world units (the built-in skins are about 105 wide; the screen is 1000 tall).`
    : '';
}

function updateWarnings() {
  const w: string[] = [];
  const { body, arm } = state;
  if (arm && arm.bbox.h > arm.bbox.w) w.push('The arm is taller than it is wide. It must point to the right; rotate the image first.');
  if (arm && state.handX <= state.pivot.x) w.push('The hand should be to the right of the shoulder joint.');
  // A phone draws ~0.8 CSS px per world unit at up to 3× pixel density, so ~2.5
  // image px per unit is already sharp. Much more just bloats the download.
  const PX_PER_UNIT = 2.5;
  for (const p of [body, arm]) {
    if (!p || p.ext === 'svg' || 1 / state.scale <= PX_PER_UNIT * 3) continue;
    const pct = Math.round(state.scale * PX_PER_UNIT * 100);
    w.push(`These images are about ${Math.round(1 / state.scale / PX_PER_UNIT)}× bigger than a phone needs. Resize both images to ~${pct}% (same amount for both, the game uses one scale) and load them again: your points are kept.`);
    break;
  }
  for (const p of [body, arm]) if (p && p.ext === 'jpg') w.push('JPEG has no transparency; use PNG, WebP or SVG.');
  $('warnings').textContent = w.join(' ');
}

// ------------------------------------------------------------------ point editors

const editors = { body: $<HTMLCanvasElement>('ed-body'), arm: $<HTMLCanvasElement>('ed-arm') };
/** image px → canvas css px transform for each editor */
const view = { body: { k: 1, ox: 0, oy: 0 }, arm: { k: 1, ox: 0, oy: 0 } };

function sizeCanvas(c: HTMLCanvasElement) {
  const r = c.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.round(r.width * dpr);
  const h = Math.round(r.height * dpr);
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  return { w: r.width, h: r.height, dpr };
}

function checker(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const s = 12;
  for (let y = 0; y < h; y += s)
    for (let x = 0; x < w; x += s) {
      ctx.fillStyle = (x / s + y / s) % 2 ? '#2a2140' : '#211934';
      ctx.fillRect(x, y, s, s);
    }
}

function marker(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, label: string, active: boolean) {
  ctx.strokeStyle = 'rgba(0,0,0,0.7)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(x - 12, y); ctx.lineTo(x + 12, y); ctx.moveTo(x, y - 12); ctx.lineTo(x, y + 12);
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, active ? 7 : 5, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.font = '600 12px system-ui';
  ctx.fillStyle = color;
  ctx.fillText(label, x + 10, y - 8);
}

function drawEditor(part: 'body' | 'arm') {
  const c = editors[part];
  const { w, h, dpr } = sizeCanvas(c);
  const ctx = c.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  checker(ctx, w, h);
  const p = state[part];
  if (!p) {
    ctx.fillStyle = '#a78bfa';
    ctx.font = '14px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText(`Load a ${part} image`, w / 2, h / 2);
    ctx.textAlign = 'start';
    return;
  }
  const k = Math.min(w / p.w, h / p.h) * 0.9;
  const ox = (w - p.w * k) / 2;
  const oy = (h - p.h * k) / 2;
  view[part] = { k, ox, oy };
  ctx.drawImage(p.img, ox, oy, p.w * k, p.h * k);
  ctx.strokeStyle = 'rgba(255,255,255,0.15)';
  ctx.setLineDash([4, 4]);
  ctx.strokeRect(ox + p.bbox.x * k, oy + p.bbox.y * k, p.bbox.w * k, p.bbox.h * k);
  ctx.setLineDash([]);
  const tx = (pt: Pt) => ({ x: ox + pt.x * k, y: oy + pt.y * k });
  if (part === 'body') {
    const a = tx(state.anchor);
    const s = tx(state.shoulder);
    marker(ctx, a.x, a.y, '#22d3ee', 'anchor', state.bodyMode === 'anchor');
    marker(ctx, s.x, s.y, '#fb923c', 'shoulder', state.bodyMode === 'shoulder');
  } else {
    const pv = tx(state.pivot);
    const hd = tx({ x: state.handX, y: state.pivot.y });
    ctx.strokeStyle = 'rgba(250,204,21,0.5)';
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(0, pv.y);
    ctx.lineTo(w, pv.y);
    ctx.stroke();
    ctx.setLineDash([]);
    marker(ctx, pv.x, pv.y, '#fb923c', 'joint', state.armMode === 'pivot');
    marker(ctx, hd.x, hd.y, '#facc15', 'hand', state.armMode === 'hand');
  }
}

function attachEditor(part: 'body' | 'arm') {
  const c = editors[part];
  let dragging = false;
  const place = (e: PointerEvent) => {
    const p = state[part];
    if (!p) return;
    const r = c.getBoundingClientRect();
    const v = view[part];
    const x = Math.min(p.w, Math.max(0, (e.clientX - r.left - v.ox) / v.k));
    const y = Math.min(p.h, Math.max(0, (e.clientY - r.top - v.oy) / v.k));
    if (part === 'body') state[state.bodyMode] = { x, y };
    else if (state.armMode === 'pivot') state.pivot = { x, y };
    else state.handX = x;
    refresh();
  };
  c.addEventListener('pointerdown', (e) => {
    dragging = true;
    try {
      c.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone */
    }
    place(e);
  });
  c.addEventListener('pointermove', (e) => dragging && place(e));
  c.addEventListener('pointerup', () => (dragging = false));
  c.addEventListener('pointercancel', () => (dragging = false));
}

// ------------------------------------------------------------------ live preview

const preview = $<HTMLCanvasElement>('preview');
const anim = {
  time: 0,
  armAngle: (state.restDeg * Math.PI) / 180,
  throwAnim: 0,
  throwAngle: 0,
  reload: 0,
  aim: null as { dx: number; dy: number } | null,
  start: null as Pt | null,
  idleFor: 0,
  darts: [] as { x: number; y: number; vx: number; vy: number; angle: number; life: number }[],
};

function throwDart(angle: number, x: number, y: number, def: SkinDef) {
  anim.throwAngle = angle;
  anim.armAngle = angle;
  anim.throwAnim = 1;
  anim.reload = 0.28;
  const h = skinHand(def, x, y, angle, 1.18);
  const speed = 1600;
  anim.darts.push({ x: h.x + Math.cos(angle) * 12, y: h.y + Math.sin(angle) * 12, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, angle, life: 1.2 });
}

function demoStep(dt: number, def: SkinDef, x: number, y: number) {
  // aim sweeps for 1.2s, throw, then rest for 1s
  const cycle = anim.time % 2.2;
  const prev = (anim.time - dt) % 2.2;
  if (cycle < 1.2) {
    const a = -Math.PI / 2 + Math.sin(anim.time * 0.9) * 0.9;
    anim.aim = { dx: Math.cos(a) * 100, dy: Math.sin(a) * 100 };
  } else {
    if (prev < 1.2 && anim.aim) throwDart(Math.atan2(anim.aim.dy, anim.aim.dx), x, y, def);
    anim.aim = null;
  }
}

let last = 0;
function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, last ? (now - last) / 1000 : 0);
  last = now;
  anim.time += dt;

  const { w, h, dpr } = sizeCanvas(preview);
  const zoom = Number($<HTMLSelectElement>('zoom').value);
  const ctx = preview.getContext('2d')!;
  const k = dpr * zoom;
  ctx.setTransform(k, 0, 0, k, 0, 0);
  const W = w / zoom;
  const H = h / zoom;
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#24433a');
  g.addColorStop(1, '#3a7a3c');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(255,120,120,0.25)';
  ctx.setLineDash([10, 12]);
  ctx.beginPath();
  ctx.moveTo(0, H - 185);
  ctx.lineTo(W, H - 185);
  ctx.stroke();
  ctx.setLineDash([]);

  const def = skin?.def;
  if (!skin || !def) {
    ctx.fillStyle = '#ddd6fe';
    ctx.font = `${14 / zoom * 1.6}px system-ui`;
    ctx.textAlign = 'center';
    ctx.fillText('Load a body and an arm', W / 2, H / 2);
    ctx.textAlign = 'start';
    return;
  }
  const x = W / 2;
  const y = H - PLAYER_Y_FROM_BOTTOM;

  if ($<HTMLInputElement>('demo').checked && !anim.start) {
    anim.idleFor += dt;
    if (anim.idleFor > 0.6) demoStep(dt, def, x, y);
  }

  // same easing as the game
  anim.throwAnim = Math.max(0, anim.throwAnim - dt / 0.3);
  anim.reload = Math.max(0, anim.reload - dt);
  let target = def.restAngle + Math.sin(anim.time * 2) * 0.06;
  if (anim.aim && Math.hypot(anim.aim.dx, anim.aim.dy) > 12) target = Math.atan2(anim.aim.dy, anim.aim.dx);
  else if (anim.throwAnim > 0) target = anim.throwAngle;
  let diff = target - anim.armAngle;
  diff = Math.atan2(Math.sin(diff), Math.cos(diff));
  anim.armAngle += diff * Math.min(1, dt * 18);
  const extend = anim.aim ? 0.82 : 1 + 0.18 * anim.throwAnim;

  if (anim.aim && Math.hypot(anim.aim.dx, anim.aim.dy) > 12) {
    const a = Math.atan2(anim.aim.dy, anim.aim.dx);
    const hd = skinHand(def, x, y, a, 1);
    ctx.setLineDash([8, 10]);
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255,255,255,0.4)';
    ctx.beginPath();
    ctx.moveTo(hd.x, hd.y);
    ctx.lineTo(hd.x + Math.cos(a) * 220, hd.y + Math.sin(a) * 220);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  drawSkin(
    ctx,
    skin,
    {
      x,
      y,
      armAngle: anim.armAngle,
      armExtend: extend,
      lean: anim.throwAnim * Math.cos(anim.armAngle) * 0.12,
      breathe: 1 + Math.sin(anim.time * 2.4) * 0.015,
      shakeX: 0,
      holdingDart: anim.reload <= 0,
    },
    k,
  );

  for (const d of anim.darts) {
    d.x += d.vx * dt;
    d.y += d.vy * dt;
    d.vx *= Math.exp(-0.9 * dt);
    d.vy *= Math.exp(-0.9 * dt);
    d.life -= dt;
    drawDart(ctx, { x: d.x, y: d.y, px: d.x, py: d.y, vx: d.vx, vy: d.vy, owner: 'me', angle: d.angle, dropped: d.life < 0.5 ? d.life : 0 });
  }
  anim.darts = anim.darts.filter((d) => d.life > 0);

  if ($<HTMLInputElement>('show-points').checked) {
    const s = skinShoulder(def, x, y);
    const hd = skinHand(def, x, y, anim.armAngle, extend);
    for (const [p, c] of [[{ x, y }, '#22d3ee'], [s, '#fb923c'], [hd, '#facc15']] as const) {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3 / zoom * 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

preview.addEventListener('pointerdown', (e) => {
  try {
    preview.setPointerCapture(e.pointerId);
  } catch {
    /* pointer already gone */
  }
  anim.start = { x: e.clientX, y: e.clientY };
  anim.aim = { dx: 0, dy: 0 };
});
preview.addEventListener('pointermove', (e) => {
  if (anim.start) anim.aim = { dx: e.clientX - anim.start.x, dy: e.clientY - anim.start.y };
});
const release = () => {
  const def = skin?.def;
  if (anim.start && anim.aim && def && Math.hypot(anim.aim.dx, anim.aim.dy) > 12) {
    const { width: w, height: h } = preview.getBoundingClientRect();
    const zoom = Number($<HTMLSelectElement>('zoom').value);
    throwDart(Math.atan2(anim.aim.dy, anim.aim.dx), w / zoom / 2, h / zoom - PLAYER_Y_FROM_BOTTOM, def);
  }
  anim.start = null;
  anim.aim = null;
  anim.idleFor = 0;
};
preview.addEventListener('pointerup', release);
preview.addEventListener('pointercancel', release);

// ------------------------------------------------------------------ output

/** File type a part is saved as: SVGs stay SVG, bitmaps are optimized to WebP. */
const savedExt = (p: Part) => (p.ext === 'svg' ? 'svg' : webpSupported ? 'webp' : 'png');
let webpSupported = document.createElement('canvas').toDataURL('image/webp').startsWith('data:image/webp');

/** What Save writes as skin.json; points in the saved images' pixels. */
function manifestFor(f: { body: number; arm: number } = { body: 1, arm: 1 }): Omit<SkinManifest, 'order'> | null {
  const { body, arm } = state;
  if (!body || !arm) return null;
  const r = (n: number, k: number) => Math.round(n * k);
  return {
    name: $<HTMLInputElement>('skin-name').value.trim() || 'My skin',
    body: { file: `body.${savedExt(body)}`, w: r(body.w, f.body), h: r(body.h, f.body), anchorX: r(state.anchor.x, f.body), anchorY: r(state.anchor.y, f.body), shoulderX: r(state.shoulder.x, f.body), shoulderY: r(state.shoulder.y, f.body), z: state.zBody },
    arm: { file: `arm.${savedExt(arm)}`, w: r(arm.w, f.arm), h: r(arm.h, f.arm), pivotX: r(state.pivot.x, f.arm), pivotY: r(state.pivot.y, f.arm), handX: r(state.handX, f.arm), z: state.zArm },
    scale: +(state.scale / f.body).toFixed(4),
    restAngle: +((state.restDeg * Math.PI) / 180).toFixed(3),
  };
}

function updateOutput() {
  const out = $<HTMLTextAreaElement>('output');
  const id = $<HTMLInputElement>('skin-id').value.trim();
  const name = $<HTMLInputElement>('skin-name').value.trim();
  const err = !id || SKIN_ID_RE.test(id) ? '' : 'Id: lowercase letters, digits and dashes, starting with a letter.';
  $('id-error').textContent = err || (name.length > SKIN_NAME_MAX ? `Name: at most ${SKIN_NAME_MAX} characters.` : '');
  const m = manifestFor(optimizeFactors());
  out.value = m
    ? `// src/assets/skins/${id || 'my-skin'}/skin.json (Save writes it with the images)\n${JSON.stringify(m, null, 2)}`
    : '// Load a body and an arm first.';
}

$('copy').addEventListener('click', async () => {
  const b = $<HTMLButtonElement>('copy');
  try {
    await navigator.clipboard.writeText($<HTMLTextAreaElement>('output').value.replace(/^\/\/.*\n/, ''));
    b.textContent = 'Copied';
  } catch {
    $<HTMLTextAreaElement>('output').select();
    b.textContent = 'Press ⌘C / Ctrl+C';
  }
  setTimeout(() => (b.textContent = 'Copy skin.json'), 1500);
});

// ------------------------------------------------------------------ sprite sheet

const MAX_SHEET = 2048;

const sheet = {
  name: '',
  file: null as File | null,
  /** pixels as loaded (≤ MAX_SHEET px) */
  src: null as Img | null,
  /** after optional background removal */
  work: null as Img | null,
  workCanvas: null as HTMLCanvasElement | null,
  detection: null as Detection | null,
  body: null as Box | null,
  arm: null as Box | null,
  /** pieces whose box the user drew by hand (use everything inside the box) */
  manual: { body: false, arm: false },
  /** auto pieces: component ids (swapped along with the boxes) */
  ids: { body: [] as number[], arm: [] as number[] },
  view: { k: 1, ox: 0, oy: 0 },
  mode: 'body' as 'body' | 'arm',
};

function imgToCanvas(img: Img): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  return c;
}

function canvasBlob(c: HTMLCanvasElement, type = 'image/png', quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode image.'))), type, quality));
}

async function loadSheet(file: File) {
  const status = $('sheet-status');
  try {
    const img = new Image();
    img.src = URL.createObjectURL(file);
    await img.decode();
    const k = Math.min(1, MAX_SHEET / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k);
    c.height = Math.round(img.naturalHeight * k);
    const cx = c.getContext('2d', { willReadFrequently: true })!;
    cx.imageSmoothingQuality = 'high';
    cx.drawImage(img, 0, 0, c.width, c.height);
    const data = cx.getImageData(0, 0, c.width, c.height);
    sheet.name = file.name.replace(/\.[^.]+$/, '');
    sheet.file = file;
    sheet.src = { data: data.data, width: c.width, height: c.height };
    $('name-sheet').textContent = `${file.name} · ${img.naturalWidth}×${img.naturalHeight}${k < 1 ? ` (working at ${c.width}×${c.height})` : ''}`;
    $<HTMLInputElement>('bg-remove').checked = hasOpaqueBorder(sheet.src);
    $('sheet-tools').hidden = false;
    processSheet(true);
  } catch {
    status.textContent = "Couldn't read that image.";
  }
}

/** Re-run background removal (and detection, unless the user drew boxes). */
function processSheet(redetect: boolean) {
  if (!sheet.src) return;
  const remove = $<HTMLInputElement>('bg-remove').checked;
  const tol = Number($<HTMLInputElement>('bg-tol').value);
  sheet.work = remove ? removeBackground(sheet.src, tol) : sheet.src;
  sheet.workCanvas = imgToCanvas(sheet.work);
  sheet.detection = detectPieces(sheet.work);
  if (redetect) applyDetection();
  else {
    // keep hand-drawn boxes; refresh the auto ones from the new detection
    const d = sheet.detection;
    if (!sheet.manual.body && d.body) ((sheet.body = d.body.box), (sheet.ids.body = d.body.ids));
    if (!sheet.manual.arm && d.arm) ((sheet.arm = d.arm.box), (sheet.ids.arm = d.arm.ids));
  }
  drawSheet();
}

function applyDetection() {
  const d = sheet.detection!;
  sheet.body = d.body?.box ?? null;
  sheet.arm = d.arm?.box ?? null;
  sheet.ids = { body: d.body?.ids ?? [], arm: d.arm?.ids ?? [] };
  sheet.manual = { body: false, arm: false };
  const pieces = d.components.filter((c) => c.count > 50).length;
  $('sheet-status').textContent = !d.body
    ? 'No shapes found. Try turning background removal on or raising the tolerance.'
    : !d.arm
      ? 'Found only one shape: draw the arm box by hand (select "arm box", then drag around the arm).'
      : `Found the body and the arm${pieces > 2 ? ` (${pieces - 2} small bits merged or ignored)` : ''}. Check the boxes, then use the pieces.`;
}

function drawSheet() {
  const c = $<HTMLCanvasElement>('ed-sheet');
  const { w, h, dpr } = sizeCanvas(c);
  const ctx = c.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  checker(ctx, w, h);
  const src = sheet.workCanvas;
  if (!src) return;
  const k = Math.min(w / src.width, h / src.height) * 0.95;
  const ox = (w - src.width * k) / 2;
  const oy = (h - src.height * k) / 2;
  sheet.view = { k, ox, oy };
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, ox, oy, src.width * k, src.height * k);
  for (const [part, color] of [['body', '#22d3ee'], ['arm', '#fb923c']] as const) {
    const b = sheet[part];
    if (!b) continue;
    ctx.strokeStyle = color;
    ctx.lineWidth = sheet.mode === part ? 3 : 2;
    ctx.setLineDash(sheet.manual[part] ? [6, 4] : []);
    ctx.strokeRect(ox + b.x * k, oy + b.y * k, b.w * k, b.h * k);
    ctx.setLineDash([]);
    ctx.fillStyle = color;
    ctx.font = '600 12px system-ui';
    ctx.fillText(sheet.manual[part] ? `${part} (drawn)` : part, ox + b.x * k + 4, oy + b.y * k - 5);
  }
}

function attachSheetEditor() {
  const c = $<HTMLCanvasElement>('ed-sheet');
  let start: { x: number; y: number } | null = null;
  const toImg = (e: PointerEvent) => {
    const r = c.getBoundingClientRect();
    const v = sheet.view;
    const img = sheet.work!;
    return {
      x: Math.min(img.width, Math.max(0, (e.clientX - r.left - v.ox) / v.k)),
      y: Math.min(img.height, Math.max(0, (e.clientY - r.top - v.oy) / v.k)),
    };
  };
  const update = (e: PointerEvent) => {
    if (!start) return;
    const p = toImg(e);
    const box = { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) };
    if (box.w < 4 || box.h < 4) return;
    sheet[sheet.mode] = box;
    sheet.manual[sheet.mode] = true;
    drawSheet();
  };
  c.addEventListener('pointerdown', (e) => {
    if (!sheet.work) return;
    try {
      c.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone */
    }
    start = toImg(e);
  });
  c.addEventListener('pointermove', update);
  c.addEventListener('pointerup', (e) => {
    update(e);
    start = null;
  });
  c.addEventListener('pointercancel', () => (start = null));
}

const inBox = (b: Box, i: number, w: number) => {
  const x = i % w;
  const y = (i / w) | 0;
  return x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h;
};

/**
 * Cuts a piece out of the sheet. Detected pieces take exactly their shapes; a
 * hand-drawn box takes everything inside it. A hand-drawn arm box wins over the
 * body, so an arm that touches the body (one merged shape) is cut off it.
 */
function cutPiece(part: 'body' | 'arm'): Img | null {
  const img = sheet.work!;
  const d = sheet.detection!;
  const box = sheet[part];
  if (!box) return null;
  const w = img.width;
  const ids = (p: 'body' | 'arm') => new Set(sheet.ids[p]);
  const armBox = sheet.arm;
  const isArm =
    sheet.manual.arm && armBox ? (i: number) => inBox(armBox, i, w) : ((s) => (i: number) => s.has(d.labels[i]))(ids('arm'));
  const all = { x: 0, y: 0, w: img.width, h: img.height };
  if (part === 'arm') {
    if (sheet.manual.arm) return extract(img, box, () => true);
    return extract(img, all, isArm);
  }
  const mine = ids('body');
  const inBody = sheet.manual.body ? () => true : (i: number) => mine.has(d.labels[i]);
  return extract(img, sheet.manual.body ? box : all, (i) => inBody(i) && !isArm(i));
}

async function usePieces() {
  const status = $('sheet-status');
  if (!sheet.work || !sheet.body || !sheet.arm) {
    status.textContent = 'Both a body box and an arm box are needed.';
    return;
  }
  const body = cutPiece('body');
  const arm = cutPiece('arm');
  if (!body || !arm) {
    status.textContent = 'One of the boxes is empty.';
    return;
  }
  // fresh pieces: forget the previous skin's points
  state.body = null;
  state.arm = null;
  await loadBlob('body', await canvasBlob(imgToCanvas(body)), `${sheet.name}-body.png`, 'fresh');
  await loadBlob('arm', await canvasBlob(imgToCanvas(arm)), `${sheet.name}-arm.png`, 'fresh');
  state.fromSheet = true;
  if (!$<HTMLInputElement>('skin-id').value) {
    const id = sheet.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^[^a-z]+/, '').slice(0, 30);
    $<HTMLInputElement>('skin-id').value = id.length >= 2 ? id : 'my-skin';
  }
  rebuild();
  const warn = arm.width < arm.height ? ' The arm is taller than it is wide: it should point to the right.' : '';
  status.textContent = `Pieces ready: body ${body.width}×${body.height}, arm ${arm.width}×${arm.height}. Now place the points.${warn}`;
}

// ------------------------------------------------------------------ export

/** Shrinks in halves first: one big step down looks jagged. */
function resize(src: HTMLImageElement, w: number, h: number): HTMLCanvasElement {
  let cur: CanvasImageSource = src;
  let cw = src.naturalWidth;
  let ch = src.naturalHeight;
  while (cw / 2 >= w && ch / 2 >= h) {
    const c = document.createElement('canvas');
    c.width = Math.round(cw / 2);
    c.height = Math.round(ch / 2);
    const cx = c.getContext('2d')!;
    cx.imageSmoothingQuality = 'high';
    cx.drawImage(cur, 0, 0, c.width, c.height);
    cur = c;
    cw = c.width;
    ch = c.height;
  }
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ox = out.getContext('2d')!;
  ox.imageSmoothingQuality = 'high';
  ox.drawImage(cur, 0, 0, w, h);
  return out;
}

function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// Same factor for both images: the game draws them with one shared scale. A
// phone needs ~2.5 image px per world unit; more only bloats the download.
const PX_PER_UNIT = 2.5;
function optimizeFactors() {
  const f = Math.min(1, state.scale * PX_PER_UNIT);
  return { body: state.body?.ext === 'svg' ? 1 : f, arm: state.arm?.ext === 'svg' ? 1 : f };
}

/** Final files: SVGs unchanged, bitmaps shrunk and encoded as WebP (PNG if unsupported). */
async function optimizedParts() {
  const f = optimizeFactors();
  const out: { part: 'body' | 'arm'; blob: Blob; ext: string }[] = [];
  for (const part of ['body', 'arm'] as const) {
    const p = state[part]!;
    if (p.ext === 'svg') {
      out.push({ part, blob: await (await fetch(p.url)).blob(), ext: 'svg' });
      continue;
    }
    const c = resize(p.img, Math.max(1, Math.round(p.w * f[part])), Math.max(1, Math.round(p.h * f[part])));
    let blob = await canvasBlob(c, 'image/webp', 0.9);
    if (blob.type !== 'image/webp') {
      webpSupported = false; // Safari can't encode WebP
      blob = await canvasBlob(c, 'image/png');
    }
    out.push({ part, blob, ext: blob.type === 'image/webp' ? 'webp' : 'png' });
  }
  return out;
}

const kb = (b: Blob) => `${Math.max(1, Math.round(b.size / 1024))} KB`;

/** Swap the lab's pieces for the optimized files, keeping the calibration. */
async function adoptParts(parts: { part: 'body' | 'arm'; blob: Blob; ext: string }[]) {
  for (const r of parts) if (r.ext !== 'svg') await loadBlob(r.part, r.blob, `${r.part}.${r.ext}`, 'keep');
  rebuild();
}

async function exportImages() {
  const status = $('export-status');
  if (!state.body || !state.arm) {
    status.textContent = 'Load a body and an arm first.';
    return;
  }
  const manifest = manifestFor(optimizeFactors())!;
  const parts = await optimizedParts();
  for (const r of parts) download(r.blob, `${r.part}.${r.ext}`);
  download(new Blob([`${JSON.stringify({ ...manifest, order: saved.length }, null, 2)}\n`], { type: 'application/json' }), 'skin.json');
  await adoptParts(parts);
  status.textContent = `Downloaded ${parts.map((r) => `${r.part}.${r.ext} (${kb(r.blob)})`).join(', ')} and skin.json. Put them in src/assets/skins/<id>/.`;
}

const toBase64 = (b: Blob) =>
  new Promise<string>((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).replace(/^data:[^,]*,/, ''));
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(b);
  });

async function saveToGame() {
  const status = $('save-status');
  const button = $<HTMLButtonElement>('save');
  const id = $<HTMLInputElement>('skin-id').value.trim();
  const name = $<HTMLInputElement>('skin-name').value.trim();
  if (!state.body || !state.arm) return void (status.textContent = 'Load a body and an arm first.');
  if (!SKIN_ID_RE.test(id)) return void (status.textContent = 'Give the skin an id first: lowercase letters, digits and dashes, starting with a letter.');
  if (!name || name.length > SKIN_NAME_MAX) return void (status.textContent = `Give the skin a name (at most ${SKIN_NAME_MAX} characters).`);
  button.disabled = true;
  status.textContent = 'Saving…';
  try {
    const manifest = manifestFor(optimizeFactors())!;
    const parts = await optimizedParts();
    const file = async (part: 'body' | 'arm') => {
      const r = parts.find((x) => x.part === part)!;
      return { ext: r.ext, data: await toBase64(r.blob) };
    };
    const sheetFile = state.fromSheet && sheet.file && $<HTMLInputElement>('save-sheet').checked ? sheet.file : null;
    const sheetExt = sheetFile?.type === 'image/webp' ? 'webp' : sheetFile?.type === 'image/jpeg' ? 'jpg' : 'png';
    const payload = {
      id,
      manifest,
      body: await file('body'),
      arm: await file('arm'),
      ...(sheetFile && sheetFile.type.match(/png|webp|jpeg/) ? { sheet: { ext: sheetExt, data: await toBase64(sheetFile) } } : {}),
    };
    const post = (overwrite: boolean) =>
      fetch('/__skin-lab/skins', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Skin-Lab': '1' },
        body: JSON.stringify({ ...payload, overwrite }),
      });
    let res = await post(false);
    if (res.status === 409) {
      if (!confirm(`A skin with the id "${id}" already exists. Replace its images and settings?`)) {
        status.textContent = 'Not saved. Change the id to save it as a new skin.';
        return;
      }
      res = await post(true);
    }
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error ?? `Save failed (${res.status}).`);
    await adoptParts(parts);
    await refreshSaved(id);
    status.textContent = `Saved ${out.files.join(', ')}. The game reloads by itself and lists "${name}" in the skin picker.`;
  } catch (e) {
    status.textContent = (e as Error).message;
  } finally {
    button.disabled = false;
  }
}

$<HTMLInputElement>('file-sheet').addEventListener('change', (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (f) void loadSheet(f);
});
{
  const drop = $('drop-sheet');
  drop.addEventListener('dragover', (e) => {
    e.preventDefault();
    drop.classList.add('over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    const f = e.dataTransfer?.files[0];
    if (f) void loadSheet(f);
  });
}
let tolFrame = 0;
$('bg-tol').addEventListener('input', () => {
  cancelAnimationFrame(tolFrame);
  tolFrame = requestAnimationFrame(() => processSheet(false));
});
$('bg-remove').addEventListener('change', () => processSheet(false));
for (const r of document.querySelectorAll<HTMLInputElement>('input[name="sheet-mode"]'))
  r.addEventListener('change', () => ((sheet.mode = r.value as 'body' | 'arm'), drawSheet()));
$('sheet-detect').addEventListener('click', () => {
  if (!sheet.work) return;
  sheet.detection = detectPieces(sheet.work);
  applyDetection();
  drawSheet();
});
$('sheet-swap').addEventListener('click', () => {
  [sheet.body, sheet.arm] = [sheet.arm, sheet.body];
  [sheet.ids.body, sheet.ids.arm] = [sheet.ids.arm, sheet.ids.body];
  [sheet.manual.body, sheet.manual.arm] = [sheet.manual.arm, sheet.manual.body];
  drawSheet();
});
$('sheet-use').addEventListener('click', () => void usePieces());
$('export').addEventListener('click', () => void exportImages());
$('save').addEventListener('click', () => void saveToGame());
attachSheetEditor();
window.addEventListener('resize', () => drawSheet());

// ------------------------------------------------------------------ wiring

for (const part of ['body', 'arm'] as const) {
  $<HTMLInputElement>(`file-${part}`).addEventListener('change', (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (f) void setFile(part, f);
  });
  const drop = $(`drop-${part}`);
  drop.addEventListener('dragover', (e) => {
    e.preventDefault();
    drop.classList.add('over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    const f = e.dataTransfer?.files[0];
    if (f) void setFile(part, f);
  });
  attachEditor(part);
}

const bindNumber = (id: string, apply: (n: number) => void, rebuildAfter = false) => {
  $<HTMLInputElement>(id).addEventListener('input', (e) => {
    const n = Number((e.target as HTMLInputElement).value);
    if (!Number.isFinite(n)) return;
    apply(n);
    if (rebuildAfter) rebuild();
    else refresh();
  });
};
bindNumber('anchor-x', (n) => (state.anchor.x = n));
bindNumber('anchor-y', (n) => (state.anchor.y = n));
bindNumber('shoulder-x', (n) => (state.shoulder.x = n));
bindNumber('shoulder-y', (n) => (state.shoulder.y = n));
bindNumber('pivot-x', (n) => (state.pivot.x = n));
bindNumber('pivot-y', (n) => (state.pivot.y = n));
bindNumber('hand-x', (n) => (state.handX = n));
bindNumber('scale', (n) => (state.scale = Math.max(0.005, n)));
bindNumber('scale-n', (n) => (state.scale = Math.max(0.005, n)));
bindNumber('rest', (n) => (state.restDeg = n));
bindNumber('rest-n', (n) => (state.restDeg = Math.min(0, Math.max(-180, n))));
bindNumber('z-body', (n) => (state.zBody = Math.round(n)));
bindNumber('z-arm', (n) => (state.zArm = Math.round(n)));
$('z-flip').addEventListener('click', () => {
  state.zArm = state.zArm > state.zBody ? state.zBody - 1 : state.zBody + 1;
  refresh();
});

for (const r of document.querySelectorAll<HTMLInputElement>('input[name="body-mode"]'))
  r.addEventListener('change', () => ((state.bodyMode = r.value as 'anchor' | 'shoulder'), refresh()));
for (const r of document.querySelectorAll<HTMLInputElement>('input[name="arm-mode"]'))
  r.addEventListener('change', () => ((state.armMode = r.value as 'pivot' | 'hand'), refresh()));
$('skin-id').addEventListener('input', updateOutput);
$('skin-name').addEventListener('input', updateOutput);

const existing = $<HTMLSelectElement>('existing');
existing.addEventListener('change', () => {
  const s = saved.find((x) => x.id === existing.value);
  if (s) void loadExisting(s);
});

window.addEventListener('resize', () => refresh());

// start with the default skin so the page is useful immediately
// Saving writes into src/assets/skins, and Vite then reloads every open page so
// the game picks up the skin. The lab doesn't use those files as modules, so skip
// reloads triggered by them here: the calibration you're working on stays put.
// (Pointing the reload at another page is how Vite's client lets a page opt out.)
import.meta.hot?.on('vite:beforeFullReload', (p: { path?: string; triggeredBy?: string }) => {
  if (p.triggeredBy?.split('\\').join('/').includes('/src/assets/skins/')) p.path = '/__skin-lab-stays.html';
});

refreshSaved()
  .then(() => {
    if (saved[0]) {
      existing.value = saved[0].id;
      return loadExisting(saved[0]);
    }
  })
  .catch((e: Error) => ($('save-status').textContent = e.message));
refresh();
requestAnimationFrame(frame);
