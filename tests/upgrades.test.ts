import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ABILITIES } from '../src/game/constants.ts';
import { averagePoints, waveConfig } from '../src/game/waves.ts';
import {
  activeBadges,
  addCoins,
  buy,
  coinsForWave,
  formatCoins,
  EXPLODE_PRICES,
  TIER_PRICES,
  getCoins,
  getTiers,
  nextPrice,
  NO_TIERS,
  playerStats,
  upgradeById,
  type Tiers,
} from '../src/game/upgrades.ts';
import { memoryStorage } from './memory-storage.ts';

const tiers = (t: Partial<Tiers>): Tiers => ({ ...NO_TIERS, ...t });

describe('dart coins and the shop', () => {
  beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
  afterEach(() => vi.unstubAllGlobals());

  it("pays the wave's points times its number, and keeps coins across games", () => {
    expect(coinsForWave(1, 130)).toBe(130);
    expect(coinsForWave(5, 800)).toBe(4000);
    expect(coinsForWave(3, 0)).toBe(0);
    addCoins(coinsForWave(5, 800));
    addCoins(coinsForWave(6, 1000));
    expect(getCoins()).toBe(10_000);
  });

  it('shows small amounts in full and big ones short', () => {
    expect(formatCoins(588)).toBe('588');
    expect(formatCoins(9_850)).toBe('9,850');
    expect(formatCoins(20_000)).toBe('20K');
    expect(formatCoins(24_641)).toBe('24.6K');
    expect(formatCoins(1_250_000)).toBe('1.2M');
    // rounds down: never looks like enough for a 20K upgrade when it isn't
    expect(formatCoins(19_999)).toBe('19.9K');
    expect(formatCoins(999_999)).toBe('999.9K');
  });

  it('prices tiers by how far one good run gets: past wave 7, 9 and 12', () => {
    // expected points of a wave where every monster dies (the kind mix averaged), plus the clear bonus
    const wavePoints = (w: number) => {
      const c = waveConfig(w);
      return Math.round(c.count * averagePoints(c) * (1 + (w - 1) * 0.15)) + 50 * w;
    };
    const run = (lastCleared: number) => Array.from({ length: lastCleared }, (_, i) => coinsForWave(i + 1, wavePoints(i + 1))).reduce((a, b) => a + b, 0);
    // waves cleared to afford each tier, i.e. reaching wave 8, 9 and 12
    for (const [i, cleared] of [7, 8, 11].entries()) {
      expect(run(cleared)).toBeGreaterThanOrEqual(TIER_PRICES[i]);
      expect(run(cleared - 1)).toBeLessThan(TIER_PRICES[i]);
    }
    // exploding darts cost three times as much: reaching wave 11, 12 and 15
    expect(upgradeById('explode').prices).toEqual([72_000, 115_200, 270_000]);
    for (const [i, cleared] of [10, 11, 14].entries()) {
      expect(run(cleared)).toBeGreaterThanOrEqual(EXPLODE_PRICES[i]);
      expect(run(cleared - 1)).toBeLessThan(EXPLODE_PRICES[i]);
    }
  });

  it('buys tiers in order, spends coins, and stops at the top tier', () => {
    const start = 200_000;
    addCoins(start);
    const prices = upgradeById('pierce').prices;
    let spent = 0;
    for (const [i, price] of prices.entries()) {
      expect(nextPrice('pierce')).toBe(price);
      const r = buy('pierce');
      spent += price;
      expect(r).toEqual({ ok: true, tier: i + 1, coins: start - spent });
    }
    expect(nextPrice('pierce')).toBeNull();
    expect(buy('pierce')).toMatchObject({ ok: false });
    expect(getTiers().pierce).toBe(prices.length);
  });

  it("refuses a purchase the player can't afford, and charges nothing", () => {
    addCoins(70_500);
    expect(buy('explode')).toEqual({ ok: false, error: 'Needs 1,500 more dart coins.' });
    expect(getCoins()).toBe(70_500);
    expect(getTiers().explode).toBe(0);
  });

  it('ignores corrupt or out-of-range saved tiers', () => {
    localStorage.setItem('dart-the-monsters:upgrades', '{"regen": 99, "multi": -3, "pierce": "2", "nope": 1}');
    expect(getTiers()).toEqual(tiers({ regen: 3 }));
    localStorage.setItem('dart-the-monsters:upgrades', 'not json');
    expect(getTiers()).toEqual(NO_TIERS);
  });
});

describe('playerStats', () => {
  it('starts from the base abilities with no upgrades', () => {
    const s = playerStats(false);
    expect(s.heal).toEqual(ABILITIES.heal);
    expect(s.multi.count).toBe(ABILITIES.multi.count);
    expect(s).toMatchObject({ slow: null, pierce: 0, explode: null });
  });

  it('life regen: each tier recharges heal 10% faster', () => {
    expect(playerStats(false, tiers({ regen: 1 })).heal.chargeTime).toBeCloseTo(ABILITIES.heal.chargeTime / 1.1);
    expect(playerStats(false, tiers({ regen: 3 })).heal.chargeTime).toBeCloseTo(ABILITIES.heal.chargeTime / 1.3);
    // stacks with the wave-8 enhancement
    expect(playerStats(true, tiers({ regen: 2 })).heal.chargeTime).toBeCloseTo(ABILITIES.heal.chargeTime / (1.1 * 1.2));
  });

  it('bigger fan: +10% darts per tier, on top of the enhancement', () => {
    expect([0, 1, 2, 3].map((t) => playerStats(false, tiers({ multi: t })).multi.count)).toEqual([9, 10, 11, 12]);
    expect([0, 1, 2, 3].map((t) => playerStats(true, tiers({ multi: t })).multi.count)).toEqual([14, 15, 17, 18]);
    expect(playerStats(true, tiers({ multi: 3 })).multi.spread).toBeGreaterThan(ABILITIES.multi.spread);
  });

  it('slow time: 25/50/75% for 5 seconds', () => {
    expect([1, 2, 3].map((t) => playerStats(false, tiers({ slow: t })).slow?.factor)).toEqual([0.25, 0.5, 0.75]);
    expect(playerStats(false, tiers({ slow: 1 })).slow?.duration).toBe(5);
  });

  it('piercing and exploding darts grow with their tier', () => {
    expect(playerStats(false, tiers({ pierce: 2 })).pierce).toBe(2);
    const e = [1, 2, 3].map((t) => playerStats(false, tiers({ explode: t })).explode!);
    for (const x of e) expect(x.damage).toBeGreaterThan(x.kill);
    expect(e[1].kill).toBeGreaterThan(e[0].kill);
    expect(e[2].kill).toBeGreaterThan(e[1].kill);
    // tier 3 is the largest blast, the size tier 1 used to be; tier 1 starts smaller
    expect(e[2]).toEqual({ kill: 45, damage: 100 });
    expect(e[0]).toEqual({ kill: 25, damage: 60 });
  });

  it('shows a badge for the enhancement and each owned upgrade', () => {
    const t = tiers({ regen: 1, pierce: 2, slow: 2 });
    const labels = activeBadges(true, t).map((b) => b.label);
    expect(labels).toEqual(['Enhanced', '+10%', '+2', '50%']);
    expect(activeBadges(false, NO_TIERS)).toEqual([]);
  });
});
