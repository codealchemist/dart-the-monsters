import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accuracy, addGame, getStats, NO_STATS, NO_TALLY, type GameTally } from '../src/game/stats.ts';
import { memoryStorage } from './memory-storage.ts';

const tally = (t: Partial<GameTally>): GameTally => ({ ...NO_TALLY, ...t });

describe('player stats', () => {
  beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
  afterEach(() => vi.unstubAllGlobals());

  it('starts empty', () => {
    expect(getStats()).toEqual(NO_STATS);
    expect(accuracy(getStats())).toBe(0);
  });

  it('adds a game as it goes, counting the game once', () => {
    const a = tally({ wave: 3, kills: 20, thrown: 40, hits: 25, bestStreak: 6, coins: 1000 });
    addGame(NO_TALLY, a);
    const b = tally({ wave: 5, kills: 45, thrown: 90, hits: 60, bestStreak: 9, coins: 3000 });
    addGame(a, b); // later in the same game: only what's new
    expect(getStats()).toEqual({ games: 1, bestWave: 5, mostKills: 45, kills: 45, thrown: 90, hits: 60, bestStreak: 9, coins: 3000 });
  });

  it('keeps the bests across games and sums the totals', () => {
    addGame(NO_TALLY, tally({ wave: 12, kills: 300, thrown: 400, hits: 320, bestStreak: 40, coins: 50_000 }));
    addGame(NO_TALLY, tally({ wave: 4, kills: 30, thrown: 60, hits: 30, bestStreak: 5, coins: 2_000 }));
    const s = getStats();
    expect(s).toMatchObject({ games: 2, bestWave: 12, mostKills: 300, kills: 330, thrown: 460, hits: 350, bestStreak: 40, coins: 52_000 });
    expect(accuracy(s)).toBeCloseTo(350 / 460);
  });

  it('ignores junk in storage', () => {
    localStorage.setItem('dart-the-monsters:stats', JSON.stringify({ games: -3, kills: 'lots', thrown: 1.5, hits: 7 }));
    expect(getStats()).toEqual({ ...NO_STATS, hits: 7 });
  });
});
