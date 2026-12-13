import { SKIN_ID_RE, validateSkinManifest } from '../../../shared/skin-manifest.ts';
import type { SkinDef } from './types.ts';

/**
 * Builds the skin list from globbed skin.json files and image URLs, both keyed
 * by path ending in `<id>/<file>`. Invalid folders are skipped with a warning
 * instead of breaking the game. Sorted by `order`, then id.
 */
export function buildCatalog(manifests: Record<string, unknown>, urls: Record<string, string>): SkinDef[] {
  const byFile = new Map<string, string>();
  for (const [path, url] of Object.entries(urls)) {
    const m = path.match(/([^/]+)\/([^/]+)$/);
    if (m) byFile.set(`${m[1]}/${m[2]}`, url);
  }
  const out: (SkinDef & { order: number })[] = [];
  for (const [path, json] of Object.entries(manifests)) {
    const id = path.match(/([^/]+)\/skin\.json$/)?.[1] ?? '';
    const res = validateSkinManifest(json);
    const problem = !SKIN_ID_RE.test(id) ? 'folder name is not a valid skin id' : !res.ok ? res.error : null;
    if (problem || !res.ok) {
      console.warn(`Skipping skin "${id}": ${problem}`);
      continue;
    }
    const m = res.value;
    const bodySrc = byFile.get(`${id}/${m.body.file}`);
    const armSrc = byFile.get(`${id}/${m.arm.file}`);
    if (!bodySrc || !armSrc) {
      console.warn(`Skipping skin "${id}": ${!bodySrc ? m.body.file : m.arm.file} not found`);
      continue;
    }
    const { file: _b, ...body } = m.body;
    const { file: _a, ...arm } = m.arm;
    out.push({ id, name: m.name, order: m.order, body: { ...body, src: bodySrc }, arm: { ...arm, src: armSrc }, scale: m.scale, restAngle: m.restAngle });
  }
  out.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  return out.map(({ order: _o, ...def }) => def);
}
