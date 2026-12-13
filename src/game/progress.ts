/**
 * Long-term progress, kept on this device: the highest wave the player has
 * ever cleared. It unlocks skins. (Stronger abilities are bought in the shop.)
 */

/** Skins that must be earned: skin id → the wave to clear first. Others are free. */
export const SKIN_UNLOCK_WAVE: Readonly<Record<string, number>> = { ranger: 5 };

const KEY = 'dart-the-monsters:best-wave';

export function bestWaveCleared(): number {
  const v = Number(localStorage.getItem(KEY));
  return Number.isInteger(v) && v > 0 ? v : 0;
}

export function unlockWave(skinId: string): number | null {
  return SKIN_UNLOCK_WAVE[skinId] ?? null;
}

export function isSkinUnlocked(skinId: string, best = bestWaveCleared()): boolean {
  const need = unlockWave(skinId);
  return need === null || best >= need;
}

export interface Unlocked {
  /** skin ids unlocked by this wave */
  skins: string[];
}

/** Records a cleared wave; says what it unlocked for the first time. */
export function recordWaveCleared(wave: number): Unlocked {
  const before = bestWaveCleared();
  if (wave <= before) return { skins: [] };
  localStorage.setItem(KEY, String(wave));
  return {
    skins: Object.keys(SKIN_UNLOCK_WAVE).filter((id) => !isSkinUnlocked(id, before) && isSkinUnlocked(id, wave)),
  };
}
