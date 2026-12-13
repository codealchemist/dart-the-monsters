import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ABILITIES } from '../src/game/constants.ts';
import { FAN_SIZES, playerStats } from '../src/game/upgrades.ts';
import { bestWaveCleared, isSkinUnlocked, recordWaveCleared } from '../src/game/progress.ts';
import { memoryStorage } from './memory-storage.ts';

describe('progress', () => {
  beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
  afterEach(() => vi.unstubAllGlobals());

  it('starts with the Ranger locked and the classic skin free', () => {
    expect(bestWaveCleared()).toBe(0);
    expect(isSkinUnlocked('ranger')).toBe(false);
    expect(isSkinUnlocked('classic')).toBe(true);
  });

  it('unlocks the Ranger after clearing wave 5, once', () => {
    expect(recordWaveCleared(4).skins).toEqual([]);
    expect(isSkinUnlocked('ranger')).toBe(false);
    expect(recordWaveCleared(5).skins).toEqual(['ranger']);
    expect(isSkinUnlocked('ranger')).toBe(true);
    expect(recordWaveCleared(6).skins).toEqual([]); // already unlocked: no second announcement
  });

  it('keeps the best wave: a later, shorter game does not lower it', () => {
    recordWaveCleared(12);
    expect(recordWaveCleared(2)).toEqual({ skins: [] });
    expect(bestWaveCleared()).toBe(12);
  });

  it('never makes abilities stronger by itself: only the shop does', () => {
    for (let w = 1; w <= 30; w++) recordWaveCleared(w);
    const s = playerStats(undefined, 30);
    expect(s.heal).toEqual({ amount: ABILITIES.heal.amount, chargeTime: ABILITIES.heal.chargeTime });
    expect(s.multi).toMatchObject({ count: FAN_SIZES[0], chargeTime: ABILITIES.multi.chargeTime });
  });
});
