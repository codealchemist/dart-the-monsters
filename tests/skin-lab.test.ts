import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listSkins, looksLike, saveSkin, type SkinDirs } from '../server/skin-lab-core.ts';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);
const SVG = Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>');
const b64 = (b: Buffer) => b.toString('base64');

const manifest = {
  name: 'Ranger HD',
  body: { w: 267, h: 392, anchorX: 134, anchorY: 227, shoulderX: 181, shoulderY: 184, z: 0 },
  arm: { w: 183, h: 61, pivotX: 24, pivotY: 31, handX: 149, z: -1 },
  scale: 0.4,
  restAngle: -0.75,
};
const payload = (extra: Record<string, unknown> = {}) => ({
  id: 'ranger-hd',
  manifest,
  body: { ext: 'webp', data: b64(WEBP) },
  arm: { ext: 'webp', data: b64(WEBP) },
  ...extra,
});

let root: string;
let dirs: SkinDirs;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'skinlab-'));
  dirs = { skins: join(root, 'src/assets/skins'), art: join(root, 'art/skins') };
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('looksLike', () => {
  it('checks magic bytes', () => {
    expect(looksLike('png', PNG)).toBe(true);
    expect(looksLike('webp', WEBP)).toBe(true);
    expect(looksLike('svg', SVG)).toBe(true);
    expect(looksLike('png', WEBP)).toBe(false);
    expect(looksLike('svg', Buffer.from('<html><svg></svg></html>'))).toBe(false);
    expect(looksLike('svg', Buffer.from('<svg onload="alert(1)"></svg>'))).toBe(false);
  });
});

describe('saveSkin', () => {
  it('writes the images and skin.json, and lists the skin', () => {
    const r = saveSkin(dirs, payload());
    expect(r.status).toBe(201);
    const dir = join(dirs.skins, 'ranger-hd');
    expect(readdirSync(dir).sort()).toEqual(['arm.webp', 'body.webp', 'skin.json']);
    const json = JSON.parse(readFileSync(join(dir, 'skin.json'), 'utf8'));
    expect(json.body.file).toBe('body.webp');
    expect(json.arm.z).toBe(-1);
    expect(json.order).toBe(0);
    expect(listSkins(dirs).map((s) => s.id)).toEqual(['ranger-hd']);
  });

  it('asks before overwriting, keeps the order, and removes images of an old format', () => {
    saveSkin(dirs, payload({ id: 'first' }));
    saveSkin(dirs, payload({ body: { ext: 'svg', data: b64(SVG) } }));
    expect(saveSkin(dirs, payload()).status).toBe(409);
    const r = saveSkin(dirs, payload({ overwrite: true }));
    expect(r.status).toBe(200);
    const dir = join(dirs.skins, 'ranger-hd');
    expect(readdirSync(dir).sort()).toEqual(['arm.webp', 'body.webp', 'skin.json']);
    expect(JSON.parse(readFileSync(join(dir, 'skin.json'), 'utf8')).order).toBe(1);
  });

  it('keeps the original sheet under art/', () => {
    const r = saveSkin(dirs, payload({ sheet: { ext: 'png', data: b64(PNG) } }), new Date('2026-12-13T10:20:30Z'));
    expect((r.body as { files: string[] }).files).toContain('art/skins/ranger-hd/sheet-20261213-102030.png');
    expect(existsSync(join(dirs.art, 'ranger-hd/sheet-20261213-102030.png'))).toBe(true);
  });

  it.each([
    ['path traversal', { id: '../evil' }],
    ['uppercase id', { id: 'Ranger' }],
    ['wrong bytes', { body: { ext: 'png', data: b64(WEBP) } }],
    ['unsupported format', { arm: { ext: 'gif', data: b64(PNG) } }],
    ['bad manifest', { manifest: { ...manifest, scale: -1 } }],
  ])('rejects %s and writes nothing', (_, extra) => {
    expect(saveSkin(dirs, payload(extra)).status).toBe(400);
    expect(existsSync(dirs.skins) ? readdirSync(dirs.skins) : []).toEqual([]);
  });

  it('ignores folders without a valid skin.json', () => {
    mkdirSync(join(dirs.skins, 'junk'), { recursive: true });
    writeFileSync(join(dirs.skins, 'junk/skin.json'), '{nope');
    expect(listSkins(dirs)).toEqual([]);
  });
});
