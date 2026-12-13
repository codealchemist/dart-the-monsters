/**
 * File operations behind the Skin Lab's Save button. Dev only: mounted by the
 * Vite dev server (see vite.config.ts), never deployed. Writes one folder per
 * skin, src/assets/skins/<id>/{body,arm}.<ext} + skin.json, and optionally the
 * original sprite sheet under art/skins/<id>/.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { SKIN_FILE_RE, SKIN_ID_RE, validateSkinManifest, type SkinManifest } from '../shared/skin-manifest.ts';

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/** request body cap, base64 of a few images */
export const MAX_REQUEST_BYTES = 40 * 1024 * 1024;

export interface SkinDirs {
  /** src/assets/skins */
  skins: string;
  /** art/skins */
  art: string;
}

export interface SavedSkin {
  id: string;
  manifest: SkinManifest;
  /** changes on every save, for cache-busting image URLs */
  version: number;
}

export interface Result {
  status: number;
  body: unknown;
}

const IMAGE_EXT = ['svg', 'png', 'webp'] as const;
const SHEET_EXT = ['png', 'webp', 'jpg'] as const;

/** Checks the file's first bytes, so a mislabeled or hostile file can't slip in. */
export function looksLike(ext: string, bytes: Buffer): boolean {
  if (ext === 'png') return bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (ext === 'webp') return bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP';
  if (ext === 'jpg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (ext === 'svg') {
    const text = bytes.toString('utf8');
    // images in <img>/canvas never run scripts, but keep the source files clean anyway
    return /^﻿?\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(text) && !/<script|javascript:|\son\w+\s*=/i.test(text);
  }
  return false;
}

function skinDir(dirs: SkinDirs, id: string): string {
  const root = resolve(dirs.skins);
  const dir = resolve(root, id);
  if (!SKIN_ID_RE.test(id) || !dir.startsWith(root + sep)) throw new Error('bad id');
  return dir;
}

function readManifest(dir: string): SkinManifest | null {
  try {
    const r = validateSkinManifest(JSON.parse(readFileSync(join(dir, 'skin.json'), 'utf8')));
    return r.ok ? r.value : null;
  } catch {
    return null;
  }
}

export function listSkins(dirs: SkinDirs): SavedSkin[] {
  if (!existsSync(dirs.skins)) return [];
  const out: SavedSkin[] = [];
  for (const e of readdirSync(dirs.skins, { withFileTypes: true })) {
    if (!e.isDirectory() || !SKIN_ID_RE.test(e.name)) continue;
    const dir = join(dirs.skins, e.name);
    const manifest = readManifest(dir);
    if (manifest) out.push({ id: e.name, manifest, version: Math.round(statSync(join(dir, 'skin.json')).mtimeMs) });
  }
  return out.sort((a, b) => a.manifest.order - b.manifest.order || a.id.localeCompare(b.id));
}

/** Write to a temp name, then rename: the game never sees a half-written file. */
function writeAtomic(path: string, data: Buffer | string) {
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}

interface FilePayload {
  ext: string;
  /** base64 */
  data: string;
}

function decode(f: unknown, allowed: readonly string[], label: string): { ext: string; bytes: Buffer } | string {
  if (typeof f !== 'object' || f === null) return `${label} is missing`;
  const { ext, data } = f as Partial<FilePayload>;
  if (typeof ext !== 'string' || !allowed.includes(ext)) return `${label} must be ${allowed.join(', ')}`;
  if (typeof data !== 'string' || data.length > (MAX_IMAGE_BYTES * 4) / 3 + 4) return `${label} is too big (max ${MAX_IMAGE_BYTES / 1024 / 1024} MB)`;
  const bytes = Buffer.from(data, 'base64');
  if (!bytes.length || !looksLike(ext, bytes)) return `${label} is not a valid ${ext.toUpperCase()} file`;
  return { ext, bytes };
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

/**
 * Saves a skin. Refuses to replace an existing one unless `overwrite` is set
 * (409, so the lab can ask first). Keeps the existing picker order on overwrite;
 * new skins go last.
 */
export function saveSkin(dirs: SkinDirs, payload: unknown, now = new Date()): Result {
  const bad = (error: string, status = 400): Result => ({ status, body: { error } });
  if (typeof payload !== 'object' || payload === null) return bad('expected a JSON object');
  const p = payload as Record<string, unknown>;
  const id = p.id;
  if (typeof id !== 'string' || !SKIN_ID_RE.test(id)) return bad('id: lowercase letters, digits and dashes, starting with a letter');
  const dir = skinDir(dirs, id);

  const body = decode(p.body, IMAGE_EXT, 'body image');
  if (typeof body === 'string') return bad(body);
  const arm = decode(p.arm, IMAGE_EXT, 'arm image');
  if (typeof arm === 'string') return bad(arm);
  const sheet = p.sheet === undefined ? null : decode(p.sheet, SHEET_EXT, 'sheet');
  if (typeof sheet === 'string') return bad(sheet);

  const exists = existsSync(dir);
  if (exists && p.overwrite !== true) return bad(`A skin named "${id}" already exists.`, 409);

  const m = typeof p.manifest === 'object' && p.manifest !== null ? (p.manifest as Record<string, unknown>) : {};
  const order = (exists ? readManifest(dir)?.order : undefined) ?? Math.max(-1, ...listSkins(dirs).map((s) => s.manifest.order)) + 1;
  const parsed = validateSkinManifest({
    ...m,
    order,
    body: { ...(m.body as object), file: `body.${body.ext}` },
    arm: { ...(m.arm as object), file: `arm.${arm.ext}` },
  });
  if (!parsed.ok) return bad(parsed.error);

  mkdirSync(dir, { recursive: true });
  writeAtomic(join(dir, `body.${body.ext}`), body.bytes);
  writeAtomic(join(dir, `arm.${arm.ext}`), arm.bytes);
  // a skin switching formats (svg → webp) must not leave the old image behind
  const keep = new Set([`body.${body.ext}`, `arm.${arm.ext}`]);
  for (const f of readdirSync(dir)) if (SKIN_FILE_RE.test(f) && !keep.has(f)) unlinkSync(join(dir, f));
  writeAtomic(join(dir, 'skin.json'), `${JSON.stringify(parsed.value, null, 2)}\n`);

  const files = [`src/assets/skins/${id}/body.${body.ext}`, `src/assets/skins/${id}/arm.${arm.ext}`, `src/assets/skins/${id}/skin.json`];
  if (sheet) {
    const artDir = join(dirs.art, id);
    mkdirSync(artDir, { recursive: true });
    const name = `sheet-${stamp(now)}.${sheet.ext}`;
    writeAtomic(join(artDir, name), sheet.bytes);
    files.push(`art/skins/${id}/${name}`);
  }
  return { status: exists ? 200 : 201, body: { id, files, manifest: parsed.value } };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/**
 * Fetch-style handler for /__skin-lab/skins: GET lists the skins on disk, POST
 * saves one. Callers must only route requests from this computer here (see
 * vite.config.ts). The custom header makes cross-site posts need a CORS
 * preflight, which this server never approves.
 */
export async function handleSkinLab(req: Request, dirs: SkinDirs): Promise<Response> {
  if (req.method === 'GET') return json(200, listSkins(dirs));
  if (req.method !== 'POST') return json(405, { error: 'method not allowed' });
  if (req.headers.get('x-skin-lab') !== '1' || !req.headers.get('content-type')?.startsWith('application/json'))
    return json(400, { error: 'bad request' });
  const text = await req.text();
  if (text.length > MAX_REQUEST_BYTES) return json(413, { error: 'images too big' });
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return json(400, { error: 'invalid JSON' });
  }
  try {
    const r = saveSkin(dirs, payload);
    return json(r.status, r.body);
  } catch (e) {
    console.error(`[skin-lab] ${(e as Error).message}`);
    return json(500, { error: 'could not write the files' });
  }
}
