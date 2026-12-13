/**
 * Skin Lab (dev only): calibrate a player skin's points and scale against the
 * real in-game drawing code, then save it straight into src/assets/skins (the
 * game picks it up by itself). Open /skin-lab.html on the dev server.
 */
import './skin-lab.css';
import { PLAYER_Y_FROM_BOTTOM } from '../game/constants.ts';
import { drawDart } from '../game/draw-dart.ts';
import { ARM, armExtend, armTarget, bodyBreathe, bodyLean, drawSkin, skinHand, skinShoulder, stepArm } from '../game/skins/draw.ts';
import { manifestToDef } from '../game/skins/catalog.ts';
// not skins/index.ts: the lab must not reload when Save writes new skin files
import { LoadedSkin } from '../game/skins/loaded.ts';
import { SKIN_ID_RE, SKIN_NAME_MAX, type SkinManifest } from '../../shared/skin-manifest.ts';
import type { SavedSkin } from '../../server/skin-lab-core.ts';
import type { SkinDef } from '../game/skins/types.ts';
import { contains, detectPieces, extract, hasOpaqueBorder, opaqueBox, removeBackground, type Box, type Detection, type Img } from './sheet.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** setPointerCapture throws if the pointer is already gone; that's harmless here. */
function capture(el: Element, e: PointerEvent) {
  try {
    el.setPointerCapture(e.pointerId);
  } catch {
    /* pointer already gone */
  }
}

/** Wires a file input and its drop zone to `onFile`. */
function bindFileDrop(inputId: string, dropId: string, onFile: (f: File) => void) {
  $<HTMLInputElement>(inputId).addEventListener('change', (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (f) onFile(f);
  });
  const drop = $(dropId);
  drop.addEventListener('dragover', (e) => {
    e.preventDefault();
    drop.classList.add('over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    const f = e.dataTransfer?.files[0];
    if (f) onFile(f);
  });
}

/**
 * Image px per world unit worth keeping: a phone draws ~0.8 CSS px per unit at up
 * to 3x density, so ~2.5 is already sharp. More only bloats the download.
 */
const PX_PER_UNIT = 2.5;

interface Part {
  url: string;
  /** file type: svg, png, webp or jpg */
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
  zBody: 0,
  zArm: 1,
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
  const b = opaqueBox({ data: cx.getImageData(0, 0, c.width, c.height).data, width: c.width, height: c.height }, 25);
  return b ? { x: b.x / k, y: b.y / k, w: b.w / k, h: b.h / k } : { x: 0, y: 0, w, h };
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
 * the same picture at another size (otherwise guesses); 'keep' always rescales
 * the existing points.
 */
async function loadBlob(part: 'body' | 'arm', blob: Blob, name: string, points: 'auto' | 'keep' = 'auto') {
  const loaded = await loadPart(URL.createObjectURL(blob), extOf(name, blob.type));
  const prev = state[part];
  if (prev?.url.startsWith('blob:')) URL.revokeObjectURL(prev.url);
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

let saved: SavedSkin[] = [];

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
  const def = manifestToDef(s.id, s.manifest, (file) => `/src/assets/skins/${s.id}/${file}?rev=${s.version}`);
  const [body, arm] = await Promise.all([loadPart(def.body.src, extOf(s.manifest.body.file, '')), loadPart(def.arm.src, extOf(s.manifest.arm.file, ''))]);
  for (const p of [state.body, state.arm]) if (p?.url.startsWith('blob:')) URL.revokeObjectURL(p.url);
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
  state.zBody = s.manifest.body.z;
  state.zArm = s.manifest.arm.z;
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

/** New images: recreate the drawable skin and refresh every view. */
function rebuild() {
  const def = currentDef();
  skin = def ? new LoadedSkin(def) : null;
  refresh();
}

let refreshFrame = 0;
/** Settings changed: redraw everything once, on the next frame (drags fire far more often). */
function refresh() {
  if (!refreshFrame) refreshFrame = requestAnimationFrame(refreshNow);
}

function refreshNow() {
  refreshFrame = 0;
  // LoadedSkin reads the geometry from its def; bitmaps are cached by size, so a new scale just renders new ones
  const def = currentDef();
  if (skin && def) Object.assign(skin.def, { ...def, body: Object.assign(skin.def.body, def.body), arm: Object.assign(skin.def.arm, def.arm) });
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
  const f = Math.min(optimizeFactors().body, optimizeFactors().arm);
  if (f < 1 / 3)
    w.push(`These images are about ${Math.round(1 / f)}× bigger than a phone needs. Save (or Download) shrinks them to ~${Math.round(f * 100)}% for you.`);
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

const checkerTile = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 24;
  const x = c.getContext('2d')!;
  x.fillStyle = '#211934';
  x.fillRect(0, 0, 24, 24);
  x.fillStyle = '#2a2140';
  x.fillRect(12, 0, 12, 12);
  x.fillRect(0, 12, 12, 12);
  return c;
})();

function checker(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = ctx.createPattern(checkerTile, 'repeat')!;
  ctx.fillRect(0, 0, w, h);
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
    capture(c, e);
    place(e);
  });
  c.addEventListener('pointermove', (e) => dragging && place(e));
  c.addEventListener('pointerup', () => (dragging = false));
  c.addEventListener('pointercancel', () => (dragging = false));
}

// ------------------------------------------------------------------ live preview

const preview = $<HTMLCanvasElement>('preview');
const zoomSelect = $<HTMLSelectElement>('zoom');
const demoBox = $<HTMLInputElement>('demo');
const pointsBox = $<HTMLInputElement>('show-points');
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
  anim.reload = ARM.reload;
  const h = skinHand(def, x, y, angle, armExtend(false, 1));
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
  const zoom = Number(zoomSelect.value);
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

  if (demoBox.checked && !anim.start) {
    anim.idleFor += dt;
    if (anim.idleFor > 0.6) demoStep(dt, def, x, y);
  }

  // the game's own arm animation
  anim.throwAnim = Math.max(0, anim.throwAnim - dt / ARM.throwTime);
  anim.reload = Math.max(0, anim.reload - dt);
  anim.armAngle = stepArm(anim.armAngle, armTarget(def.restAngle, anim.time, anim.aim, anim.throwAnim, anim.throwAngle), dt);
  const extend = armExtend(!!anim.aim, anim.throwAnim);

  if (anim.aim && Math.hypot(anim.aim.dx, anim.aim.dy) > ARM.deadzone) {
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
      lean: bodyLean(anim.throwAnim, anim.armAngle),
      breathe: bodyBreathe(anim.time),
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

  if (pointsBox.checked) {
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
  capture(preview, e);
  anim.start = { x: e.clientX, y: e.clientY };
  anim.aim = { dx: 0, dy: 0 };
});
preview.addEventListener('pointermove', (e) => {
  if (anim.start) anim.aim = { dx: e.clientX - anim.start.x, dy: e.clientY - anim.start.y };
});
const release = () => {
  const def = skin?.def;
  if (anim.start && anim.aim && def && Math.hypot(anim.aim.dx, anim.aim.dy) > ARM.deadzone) {
    const { width: w, height: h } = preview.getBoundingClientRect();
    const zoom = Number(zoomSelect.value);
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

type Ext = { body: string; arm: string };

/**
 * What Save writes as skin.json, with points in the saved images' pixels (`f`:
 * shrink factor per part) and the saved file types (`ext`, defaulting to the
 * predicted ones for the preview).
 */
function manifestFor(f = optimizeFactors(), ext?: Ext): Omit<SkinManifest, 'order'> | null {
  const { body, arm } = state;
  if (!body || !arm) return null;
  ext ??= { body: savedExt(body), arm: savedExt(arm) };
  const r = (n: number, k: number) => Math.round(n * k);
  return {
    name: $<HTMLInputElement>('skin-name').value.trim() || 'My skin',
    body: { file: `body.${ext.body}`, w: r(body.w, f.body), h: r(body.h, f.body), anchorX: r(state.anchor.x, f.body), anchorY: r(state.anchor.y, f.body), shoulderX: r(state.shoulder.x, f.body), shoulderY: r(state.shoulder.y, f.body), z: state.zBody },
    arm: { file: `arm.${ext.arm}`, w: r(arm.w, f.arm), h: r(arm.h, f.arm), pivotX: r(state.pivot.x, f.arm), pivotY: r(state.pivot.y, f.arm), handX: r(state.handX, f.arm), z: state.zArm },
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
  const m = manifestFor();
  out.value = m ? JSON.stringify(m, null, 2) : '';
}

$('copy').addEventListener('click', async () => {
  const b = $<HTMLButtonElement>('copy');
  try {
    await navigator.clipboard.writeText($<HTMLTextAreaElement>('output').value);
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

/** WebP quality for archived sprite sheets: ~11× smaller than PNG with no visible change. */
const SHEET_WEBP_QUALITY = 0.9;

/**
 * The sprite sheet to keep in art/skins/: re-encoded as WebP at full size, or
 * the original file when that's already smaller (or WebP can't be encoded).
 */
async function archivedSheet(file: File): Promise<{ blob: Blob; ext: string }> {
  const original = { blob: file as Blob, ext: extOf(file.name, file.type) };
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext('2d')!.drawImage(img, 0, 0);
    const webp = await canvasBlob(c, 'image/webp', SHEET_WEBP_QUALITY);
    return webp.type === 'image/webp' && webp.size < file.size ? { blob: webp, ext: 'webp' } : original;
  } catch {
    return original;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function loadSheet(file: File) {
  const status = $('sheet-status');
  try {
    const img = new Image();
    img.src = URL.createObjectURL(file);
    await img.decode().finally(() => URL.revokeObjectURL(img.src));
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
  if (redetect || !sheet.manual.body || !sheet.manual.arm) sheet.detection = detectPieces(sheet.work);
  const d = sheet.detection;
  if (redetect) applyDetection();
  else if (d) {
    // keep hand-drawn boxes; refresh the auto ones from the new detection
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
    capture(c, e);
    start = toImg(e);
  });
  c.addEventListener('pointermove', update);
  c.addEventListener('pointerup', (e) => {
    update(e);
    start = null;
  });
  c.addEventListener('pointercancel', () => (start = null));
}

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
  const armIds = new Set(sheet.ids.arm);
  const bodyIds = new Set(sheet.ids.body);
  const armBox = sheet.arm;
  const isArm = (i: number) => (sheet.manual.arm && armBox ? contains(armBox, i % w, (i / w) | 0) : armIds.has(d.labels[i]));
  const all = { x: 0, y: 0, w: img.width, h: img.height };
  if (part === 'arm') return sheet.manual.arm ? extract(img, box, () => true) : extract(img, all, isArm);
  if (sheet.manual.body) return extract(img, box, (i) => !isArm(i));
  return extract(img, all, (i) => bodyIds.has(d.labels[i]) && !isArm(i));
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
  // fresh pieces: forget the previous skin's points (with no previous part, loadBlob guesses)
  for (const p of [state.body, state.arm]) if (p?.url.startsWith('blob:')) URL.revokeObjectURL(p.url);
  state.body = null;
  state.arm = null;
  const [bodyBlob, armBlob] = await Promise.all([canvasBlob(imgToCanvas(body)), canvasBlob(imgToCanvas(arm))]);
  await Promise.all([loadBlob('body', bodyBlob, `${sheet.name}-body.png`), loadBlob('arm', armBlob, `${sheet.name}-arm.png`)]);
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

/** Shrink factor per part: the same for both bitmaps (the game uses one scale); SVGs stay as they are. */
function optimizeFactors() {
  const f = Math.min(1, state.scale * PX_PER_UNIT);
  return { body: state.body?.ext === 'svg' ? 1 : f, arm: state.arm?.ext === 'svg' ? 1 : f };
}

/** Final files: SVGs unchanged, bitmaps shrunk and encoded as WebP (PNG if unsupported). */
async function optimizedParts() {
  const f = optimizeFactors();
  const encode = async (part: 'body' | 'arm') => {
    const p = state[part]!;
    if (p.ext === 'svg') return { part, blob: await (await fetch(p.url)).blob(), ext: 'svg' };
    const c = resize(p.img, Math.max(1, Math.round(p.w * f[part])), Math.max(1, Math.round(p.h * f[part])));
    let blob = await canvasBlob(c, 'image/webp', 0.9);
    if (blob.type !== 'image/webp') {
      webpSupported = false; // Safari can't encode WebP
      blob = await canvasBlob(c, 'image/png');
    }
    return { part, blob, ext: blob.type === 'image/webp' ? 'webp' : 'png' };
  };
  const [body, arm] = await Promise.all([encode('body'), encode('arm')]);
  return { body, arm, ext: { body: body.ext, arm: arm.ext } };
}

const kb = (b: Blob) => `${Math.max(1, Math.round(b.size / 1024))} KB`;

type Parts = Awaited<ReturnType<typeof optimizedParts>>;

/** Swap the lab's pieces for the optimized files, keeping the calibration. */
async function adoptParts({ body, arm }: Parts) {
  await Promise.all([body, arm].filter((r) => r.ext !== 'svg').map((r) => loadBlob(r.part, r.blob, `${r.part}.${r.ext}`, 'keep')));
  rebuild();
}

async function exportImages() {
  const status = $('export-status');
  if (!state.body || !state.arm) {
    status.textContent = 'Load a body and an arm first.';
    return;
  }
  const parts = await optimizedParts();
  const manifest = manifestFor(optimizeFactors(), parts.ext)!;
  for (const r of [parts.body, parts.arm]) download(r.blob, `${r.part}.${r.ext}`);
  download(new Blob([`${JSON.stringify(manifest, null, 2)}\n`], { type: 'application/json' }), 'skin.json');
  await adoptParts(parts);
  status.textContent = `Downloaded ${[parts.body, parts.arm].map((r) => `${r.part}.${r.ext} (${kb(r.blob)})`).join(', ')} and skin.json. Put them in src/assets/skins/<id>/.`;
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
    const parts = await optimizedParts();
    const manifest = manifestFor(optimizeFactors(), parts.ext)!;
    const sheetFile = state.fromSheet && sheet.file && $<HTMLInputElement>('save-sheet').checked ? sheet.file : null;
    const sheetOut = sheetFile && extOf(sheetFile.name, sheetFile.type) !== 'svg' ? await archivedSheet(sheetFile) : null;
    const [body, arm, sheetData] = await Promise.all([toBase64(parts.body.blob), toBase64(parts.arm.blob), sheetOut ? toBase64(sheetOut.blob) : null]);
    const payload = {
      id,
      manifest,
      body: { ext: parts.body.ext, data: body },
      arm: { ext: parts.arm.ext, data: arm },
      ...(sheetOut && sheetData ? { sheet: { ext: sheetOut.ext, data: sheetData } } : {}),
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

bindFileDrop('file-sheet', 'drop-sheet', (f) => void loadSheet(f));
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
  bindFileDrop(`file-${part}`, `drop-${part}`, (f) => void setFile(part, f));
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
