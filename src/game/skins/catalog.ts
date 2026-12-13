import { SKIN_ID_RE, validateSkinManifest, type SkinManifest } from '../../../shared/skin-manifest.ts';
import type { SkinDef } from './types.ts';

/** A skin.json plus its id and image URLs, as the game draws it. */
export function manifestToDef(id: string, m: SkinManifest, urlOf: (file: string) => string): SkinDef {
  const { file: bodyFile, ...body } = m.body;
  const { file: armFile, ...arm } = m.arm;
  return { id, name: m.name, body: { ...body, src: urlOf(bodyFile) }, arm: { ...arm, src: urlOf(armFile) }, scale: m.scale, restAngle: m.restAngle };
}

/**
 * Builds the skin list from globbed skin.json files and image URLs, both keyed
 * by path ending in `<id>/<file>`. Invalid folders are skipped with a warning
 * instead of breaking the game. Sorted by `order`, then id.
 */
export function buildCatalog(manifests: Record<string, unknown>, urls: Record<string, string>): SkinDef[] {
  const byFile = new Map<string, string>();
  for (const [path, url] of Object.entries(urls)) {
    const m = path.match(/([^/]+\/[^/]+)$/);
    if (m) byFile.set(m[1], url);
  }
  const valid: { id: string; m: SkinManifest }[] = [];
  for (const [path, json] of Object.entries(manifests)) {
    const id = path.match(/([^/]+)\/skin\.json$/)?.[1] ?? '';
    const res = validateSkinManifest(json);
    const problem = !SKIN_ID_RE.test(id)
      ? 'folder name is not a valid skin id'
      : !res.ok
        ? res.error
        : [res.value.body.file, res.value.arm.file].find((f) => !byFile.has(`${id}/${f}`))?.concat(' not found');
    if (problem || !res.ok) console.warn(`Skipping skin "${id}": ${problem}`);
    else valid.push({ id, m: res.value });
  }
  valid.sort((a, b) => a.m.order - b.m.order || a.id.localeCompare(b.id));
  return valid.map(({ id, m }) => manifestToDef(id, m, (file) => byFile.get(`${id}/${file}`)!));
}
