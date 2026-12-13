import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { claimPaidGame, PAID_GAMES, paidGamesLeft, paidGamesToday } from '../src/game/daily.ts';
import { memoryStorage } from './memory-storage.ts';

describe('daily limit: the first 3 games pay', () => {
  beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
  afterEach(() => vi.unstubAllGlobals());

  it('gives out 3 paid games a day, then none', () => {
    const now = new Date(2026, 11, 13, 12, 0);
    expect(PAID_GAMES).toBe(3);
    expect(paidGamesLeft(now)).toBe(3);
    expect([1, 2, 3, 4, 5].map(() => claimPaidGame(now))).toEqual([true, true, true, false, false]);
    expect(paidGamesToday(now)).toBe(3);
    expect(paidGamesLeft(now)).toBe(0);
  });

  it('starts over the next day', () => {
    const late = new Date(2026, 11, 13, 23, 59);
    const morning = new Date(2026, 11, 14, 8, 0);
    for (let i = 0; i < PAID_GAMES; i++) claimPaidGame(late);
    expect(claimPaidGame(late)).toBe(false);
    expect(paidGamesLeft(morning)).toBe(3);
    expect(claimPaidGame(morning)).toBe(true);
  });

  it('shrugs off a corrupt record', () => {
    localStorage.setItem('dart-the-monsters:daily', '{oops');
    expect(paidGamesLeft()).toBe(3);
  });
});
