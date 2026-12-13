import { buildCatalog } from './catalog.ts';
import type { SkinDef } from './types.ts';

export type { SkinDef } from './types.ts';
export { LoadedSkin } from './loaded.ts';

/**
 * Every folder in src/assets/skins with a skin.json is a skin; no list to edit.
 * The Skin Lab's Save button writes these folders, and Vite reloads the game.
 */
export const SKINS: SkinDef[] = buildCatalog(
  import.meta.glob('../../assets/skins/*/skin.json', { eager: true, import: 'default' }),
  import.meta.glob<string>('../../assets/skins/*/{body,arm}.{svg,png,webp}', { eager: true, query: '?url', import: 'default' }),
);

if (!SKINS.length) throw new Error('No player skins found in src/assets/skins');

const KEY = 'dart-the-monsters:skin';

export function getSkinId(): string {
  const id = localStorage.getItem(KEY);
  return SKINS.some((s) => s.id === id) ? id! : SKINS[0].id;
}

export function setSkinId(id: string) {
  localStorage.setItem(KEY, id);
}

export function skinById(id: string): SkinDef {
  return SKINS.find((s) => s.id === id) ?? SKINS[0];
}
