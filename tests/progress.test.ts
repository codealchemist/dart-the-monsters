import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ABILITIES } from '../src/game/constants.ts';
import { playerStats } from '../src/game/upgrades.ts';
import { abilitiesUpgraded, bestWaveCleared, isSkinUnlocked, recordWaveCleared, UPGRADE_WAVE } from '../src/game/progress.ts';

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

describe('progress', () => {
  beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
  afterEach(() => vi.unstubAllGlobals());

  it('starts with the Ranger locked and the classic skin free', () => {
    expect(bestWaveCleared()).toBe(0);
    expect(isSkinUnlocked('ranger')).toBe(false);
    expect(isSkinUnlocked('classic')).toBe(true);
    expect(abilitiesUpgraded()).toBe(false);
  });

  it('unlocks the Ranger after clearing wave 5, once', () => {
    expect(recordWaveCleared(4).skins).toEqual([]);
    expect(isSkinUnlocked('ranger')).toBe(false);
    expect(recordWaveCleared(5).skins).toEqual(['ranger']);
    expect(isSkinUnlocked('ranger')).toBe(true);
    expect(recordWaveCleared(6).skins).toEqual([]); // already unlocked: no second announcement
  });

  it('upgrades the abilities for good after clearing wave 8', () => {
    for (let w = 1; w < UPGRADE_WAVE; w++) expect(recordWaveCleared(w).upgraded).toBe(false);
    expect(recordWaveCleared(UPGRADE_WAVE).upgraded).toBe(true);
    expect(abilitiesUpgraded()).toBe(true);
    // a later, shorter game doesn't take it back
    expect(recordWaveCleared(2)).toEqual({ skins: [], upgraded: false });
    expect(bestWaveCleared()).toBe(UPGRADE_WAVE);
    expect(abilitiesUpgraded()).toBe(true);
  });

  it('enhanced abilities heal more, fire 50% more darts and recharge 10% faster', () => {
    const base = playerStats(false);
    const up = playerStats(true);
    expect(base.heal.amount).toBe(ABILITIES.heal.amount);
    expect(base.multi.count).toBe(ABILITIES.multi.count);
    expect(up.heal.amount).toBe(60);
    expect(up.multi.count).toBe(14);
    expect(up.heal.chargeTime).toBeCloseTo(ABILITIES.heal.chargeTime / 1.1);
    expect(up.multi.chargeTime).toBeCloseTo(ABILITIES.multi.chargeTime / 1.1);
  });
});
