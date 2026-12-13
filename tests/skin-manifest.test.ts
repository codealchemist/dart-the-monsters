import { describe, expect, it, vi } from 'vitest';
import { validateSkinManifest } from '../shared/skin-manifest.ts';
import { buildCatalog } from '../src/game/skins/catalog.ts';

const sample = () => ({
  name: 'Ranger HD',
  order: 2,
  body: { file: 'body.webp', w: 267, h: 392, anchorX: 134, anchorY: 227, shoulderX: 181, shoulderY: 184, z: 0 },
  arm: { file: 'arm.webp', w: 183, h: 61, pivotX: 24, pivotY: 31, handX: 149, z: -1 },
  scale: 0.4,
  restAngle: -0.75,
});

describe('validateSkinManifest', () => {
  it('accepts a valid manifest and drops unknown fields', () => {
    const r = validateSkinManifest({ ...sample(), extra: 1, body: { ...sample().body, junk: 'x' } });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value).toEqual(sample());
      expect('extra' in r.value).toBe(false);
    }
  });
  it.each([
    ['bad file name', { body: { ...sample().body, file: '../x.webp' } }],
    ['arm file under the body', { body: { ...sample().body, file: 'arm.webp' } }],
    ['unsupported format', { arm: { ...sample().arm, file: 'arm.gif' } }],
    ['missing point', { arm: { ...sample().arm, handX: undefined } }],
    ['non-numeric scale', { scale: '0.4' }],
    ['empty name', { name: '  ' }],
    ['huge z', { arm: { ...sample().arm, z: 1000 } }],
  ])('rejects %s', (_, patch) => {
    expect(validateSkinManifest({ ...sample(), ...patch }).ok).toBe(false);
  });
});

describe('buildCatalog', () => {
  const urls = {
    '../../assets/skins/hd/body.webp': '/a/hd-body.webp',
    '../../assets/skins/hd/arm.webp': '/a/hd-arm.webp',
    '../../assets/skins/old/body.svg': '/a/old-body.svg',
    '../../assets/skins/old/arm.svg': '/a/old-arm.svg',
  };
  const old = { ...sample(), order: 0, body: { ...sample().body, file: 'body.svg' }, arm: { ...sample().arm, file: 'arm.svg' } };

  it('resolves image URLs and sorts by order', () => {
    const skins = buildCatalog({ '../../assets/skins/hd/skin.json': sample(), '../../assets/skins/old/skin.json': old }, urls);
    expect(skins.map((s) => s.id)).toEqual(['old', 'hd']);
    expect(skins[1].body.src).toBe('/a/hd-body.webp');
    expect(skins[1].arm.z).toBe(-1);
  });
  it('skips broken folders instead of failing', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const skins = buildCatalog(
      {
        '../../assets/skins/hd/skin.json': sample(),
        '../../assets/skins/Bad Name/skin.json': sample(),
        '../../assets/skins/noimg/skin.json': sample(),
        '../../assets/skins/old/skin.json': { ...old, scale: 'big' },
      },
      urls,
    );
    expect(skins.map((s) => s.id)).toEqual(['hd']);
    expect(warn).toHaveBeenCalledTimes(3);
    warn.mockRestore();
  });
});
