import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ABILITIES } from '../src/game/constants.ts';
import {
  activeBadges,
  addCoins,
  buy,
  coinsForWave,
  getCoins,
  getTiers,
  nextPrice,
  NO_TIERS,
  playerStats,
  UPGRADES,
  type Tiers,
} from '../src/game/upgrades.ts';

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

const tiers = (t: Partial<Tiers>): Tiers => ({ ...NO_TIERS, ...t });

describe('dart coins and the shop', () => {
  beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
  afterEach(() => vi.unstubAllGlobals());

  it('pays more for later waves and keeps coins across games', () => {
    expect(coinsForWave(1)).toBe(1);
    expect(coinsForWave(5)).toBe(5);
    for (let w = 1; w <= 8; w++) addCoins(coinsForWave(w));
    expect(getCoins()).toBe(36);
  });

  it('buys tiers in order, spends coins, and stops at the top tier', () => {
    addCoins(1000);
    const prices = UPGRADES.find((u) => u.id === 'pierce')!.prices;
    let spent = 0;
    for (const [i, price] of prices.entries()) {
      expect(nextPrice('pierce')).toBe(price);
      const r = buy('pierce');
      spent += price;
      expect(r).toEqual({ ok: true, tier: i + 1, coins: 1000 - spent });
    }
    expect(nextPrice('pierce')).toBeNull();
    expect(buy('pierce')).toMatchObject({ ok: false });
    expect(getTiers().pierce).toBe(prices.length);
  });

  it("refuses a purchase the player can't afford, and charges nothing", () => {
    addCoins(10);
    expect(buy('explode')).toEqual({ ok: false, error: 'Needs 50 more dart coins.' });
    expect(getCoins()).toBe(10);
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
    expect(e[2].kill).toBeGreaterThan(e[0].kill);
  });

  it('shows a badge for the enhancement and each owned upgrade', () => {
    const t = tiers({ regen: 1, pierce: 2, slow: 2 });
    const labels = activeBadges(true, t, playerStats(true, t)).map((b) => b.label);
    expect(labels).toEqual(['Enhanced', '+10%', '+2', '50%']);
    expect(activeBadges(false, NO_TIERS, playerStats(false))).toEqual([]);
  });
});
