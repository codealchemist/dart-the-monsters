/**
 * Dart coins and the shop's permanent upgrades, kept on this device.
 *
 * Coins are earned by clearing waves (see REWARD) and spent in the shop on
 * tiers of five upgrades: the only way abilities get stronger. `playerStats`
 * turns the bought tiers into the numbers the game uses. Every tunable value
 * lives here.
 */
import { ABILITIES } from './constants.ts';
import { lockedCoins } from './outbox.ts';

export type UpgradeId = 'regen' | 'multi' | 'pierce' | 'slow' | 'explode';
export type Tiers = Record<UpgradeId, number>;

export interface UpgradeDef {
  id: UpgradeId;
  name: string;
  color: string;
  /** SVG path data on a 24×24 grid, stroked; shared by the shop (DOM) and the HUD (canvas) */
  icon: string;
  /** price of each tier, in dart coins; its length is the number of tiers */
  prices: readonly number[];
  /** what a tier gives, e.g. "+20% heal recharge speed" */
  describe(tier: number): string;
  /** short label for the in-game badge, e.g. "+20%" or "×15" */
  badge(tier: number, stats: PlayerStats): string;
}

/**
 * Price of each tier, the same for every upgrade but exploding darts. One good
 * game (every monster killed) has earned about 27K by clearing wave 10, 44K by
 * wave 12 and 91K by wave 20, so it affords tier 1 after 10 waves, tier 2 after
 * 12 and tier 3 after 20.
 */
export const TIER_PRICES = [24_000, 38_400, 90_000] as const;

/**
 * Exploding darts are the strongest upgrade, so they cost 3.75 times as much:
 * 90,000 / 144,000 / 337,500. One good game affords tier 1 once it clears
 * wave 20; the higher tiers take savings from several days.
 */
export const EXPLODE_PRICES = TIER_PRICES.map((p) => Math.round(p * 3.75));

/** Life regen: the heal recharges this much faster per tier. */
export const PER_TIER = 0.1;
/** Darts in the multi-dart fan by Bigger fan tier: 5 without it, then 10, 15 and 20. */
export const FAN_SIZES = [5, 10, 15, 20] as const;
/** Without Bigger fan, multi-dart becomes available when a game reaches this wave. */
export const MULTI_WAVE = 7;
const pct = (f: number) => `${Math.round(f * 100)}%`;

const ICONS = {
  regen: 'M12 20s-7-4.4-7-9.6A3.9 3.9 0 0 1 12 8a3.9 3.9 0 0 1 7 2.4C19 15.6 12 20 12 20zM12 11v5M9.5 13.5h5',
  multi: 'M12 21 5 5M12 21V3M12 21l7-16',
  pierce: 'M2 12h17M15 7l5 5-5 5M8 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6',
  slow: 'M6 3h12M6 21h12M7 3c0 6 10 5 10 9s-10 3-10 9M17 3c0 6-10 5-10 9s10 3 10 9',
  explode: 'M12 2l1.8 5.6L19 5l-2.6 5.2L22 12l-5.6 1.8L19 19l-5.2-2.6L12 22l-1.8-5.6L5 19l2.6-5.2L2 12l5.6-1.8L5 5l5.2 2.6z',
} as const;

/** Slow time: lasts this long, recharges in this long once used. */
export const SLOW = { duration: 5, chargeTime: 30, factors: [0.25, 0.5, 0.75] } as const;
/**
 * Exploding darts, by tier: monsters within `kill` die, those out to `damage`
 * lose 1 HP (world units). Tier 1 starts small; tier 3 is the largest blast.
 */
export const EXPLODE = [
  { kill: 25, damage: 60 },
  { kill: 35, damage: 80 },
  { kill: 45, damage: 100 },
] as const;

export const UPGRADES: readonly UpgradeDef[] = [
  {
    id: 'regen',
    name: 'Life regen',
    color: '#4ade80',
    icon: ICONS.regen,
    prices: TIER_PRICES,
    describe: (t) => `Heal recharges ${pct(t * PER_TIER)} faster`,
    badge: (t) => `+${pct(t * PER_TIER)}`,
  },
  {
    id: 'multi',
    name: 'Bigger fan',
    color: '#fbbf24',
    icon: ICONS.multi,
    prices: TIER_PRICES,
    describe: (t) => `The multi-dart fan throws ${FAN_SIZES[t]} darts${t === 1 ? ', from wave 1' : ''}`,
    badge: (_t, s) => `×${s.multi?.count}`,
  },
  {
    id: 'pierce',
    name: 'Piercing darts',
    color: '#22d3ee',
    icon: ICONS.pierce,
    prices: TIER_PRICES,
    describe: (t) => `After a kill, darts fly on through ${t} more monster${t === 1 ? '' : 's'}`,
    badge: (t) => `+${t}`,
  },
  {
    id: 'slow',
    name: 'Slow time',
    color: '#a78bfa',
    icon: ICONS.slow,
    prices: TIER_PRICES,
    describe: (t) => `${t === 1 ? 'New ability: m' : 'M'}onsters move ${pct(SLOW.factors[t - 1])} slower for ${SLOW.duration}s`,
    badge: (t) => pct(SLOW.factors[t - 1]),
  },
  {
    id: 'explode',
    name: 'Exploding darts',
    color: '#f97316',
    icon: ICONS.explode,
    prices: EXPLODE_PRICES,
    describe: (t) => `Hits explode: kill close by, 1 damage farther out (blast size ${t})`,
    badge: (t) => `T${t}`,
  },
];

export const upgradeById = (id: UpgradeId) => UPGRADES.find((u) => u.id === id)!;
export const NO_TIERS: Tiers = { regen: 0, multi: 0, pierce: 0, slow: 0, explode: 0 };

/**
 * Dart coins per point scored, by wave: the rate climbs to its peak at
 * PEAK_WAVE, so a first upgrade takes a run of 10 waves, then falls each wave
 * after (upgrades make long runs easier), never below MIN_WAVE_COINS a wave.
 */
export const REWARD = { peakWave: 10, perWave: 0.3, falloff: 0.8, minWaveCoins: 1_000 } as const;

export function coinRate(n: number): number {
  const peak = REWARD.peakWave;
  return n <= peak ? REWARD.perWave * n : REWARD.perWave * peak * REWARD.falloff ** (n - peak);
}

/**
 * Coins for clearing wave `n` after scoring `points` in it; nothing when the
 * game isn't `paid` (today's paid games were used up: see daily.ts).
 */
export function coinsForWave(n: number, points: number, paid = true): number {
  if (!paid) return 0;
  const coins = Math.max(0, points) * coinRate(n);
  return Math.round(n > REWARD.peakWave ? Math.max(REWARD.minWaveCoins, coins) : coins);
}

/**
 * Coin amounts for display: 9,850 in full, 24.6K and 1.2M when they get big.
 * Big ones round *down*, so 19,960 reads 19.9K and never looks like enough
 * for a 20K upgrade.
 */
/** A whole number with thousands separators: 24,641. */
export const formatNumber = (n: number) => n.toLocaleString('en-US');

export function formatCoins(n: number): string {
  const abs = Math.abs(n);
  if (abs < 10_000) return formatNumber(n);
  const [unit, size] = abs < 1_000_000 ? ['K', 1_000] : ['M', 1_000_000];
  const short = Math.floor((abs / size) * 10) / 10; // one decimal, truncated
  return `${n < 0 ? '-' : ''}${formatNumber(short)}${unit}`;
}

export interface PlayerStats {
  heal: { chargeTime: number; amount: number };
  /** null until bought (Bigger fan) or the game reaches MULTI_WAVE */
  multi: { chargeTime: number; count: number; spread: number } | null;
  /** null until bought */
  slow: { chargeTime: number; duration: number; factor: number } | null;
  /** extra monsters a dart flies through after a kill */
  pierce: number;
  explode: { kill: number; damage: number } | null;
}

/** The numbers the game uses for these tiers, at this wave of a game. */
export function playerStats(tiers: Tiers = NO_TIERS, wave = 1): PlayerStats {
  const count = FAN_SIZES[tiers.multi];
  return {
    heal: {
      amount: ABILITIES.heal.amount,
      chargeTime: ABILITIES.heal.chargeTime / (1 + PER_TIER * tiers.regen),
    },
    multi:
      tiers.multi || wave >= MULTI_WAVE
        ? {
            count,
            chargeTime: ABILITIES.multi.chargeTime,
            // a few degrees wider as the fan grows, so darts don't bunch up
            spread: Math.min(1.35, ABILITIES.multi.spread * (1 + 0.025 * (count - FAN_SIZES[0]))),
          }
        : null,
    slow: tiers.slow ? { chargeTime: SLOW.chargeTime, duration: SLOW.duration, factor: SLOW.factors[tiers.slow - 1] } : null,
    pierce: tiers.pierce,
    explode: tiers.explode ? EXPLODE[tiers.explode - 1] : null,
  };
}

// ------------------------------------------------------------------ saved state

const COINS_KEY = 'dart-the-monsters:coins';
const TIERS_KEY = 'dart-the-monsters:upgrades';

export function getCoins(): number {
  const v = Number(localStorage.getItem(COINS_KEY));
  return Number.isInteger(v) && v > 0 ? v : 0;
}

/** Coins that can be spent or sent: the total minus those locked in transfers. */
export function spendableCoins(): number {
  return Math.max(0, getCoins() - lockedCoins());
}

/** Takes coins out of the total (a settled transfer); never below zero. */
export function removeCoins(n: number): number {
  const total = Math.max(0, getCoins() - Math.max(0, Math.floor(n)));
  localStorage.setItem(COINS_KEY, String(total));
  return total;
}

export function addCoins(n: number): number {
  const total = getCoins() + Math.max(0, Math.floor(n));
  localStorage.setItem(COINS_KEY, String(total));
  return total;
}

export function getTiers(): Tiers {
  let saved: Partial<Record<string, unknown>> = {};
  try {
    saved = JSON.parse(localStorage.getItem(TIERS_KEY) ?? '{}') ?? {};
  } catch {
    // corrupt: start over
  }
  const tiers = { ...NO_TIERS };
  for (const u of UPGRADES) {
    const t = saved[u.id];
    if (typeof t === 'number' && Number.isInteger(t)) tiers[u.id] = Math.min(u.prices.length, Math.max(0, t));
  }
  return tiers;
}

/** Price of the next tier, or null when the upgrade is maxed. */
export function nextPrice(id: UpgradeId, tiers = getTiers()): number | null {
  return upgradeById(id).prices[tiers[id]] ?? null;
}

export type BuyResult = { ok: true; tier: number; coins: number } | { ok: false; error: string };

export function buy(id: UpgradeId): BuyResult {
  const tiers = getTiers();
  const price = nextPrice(id, tiers);
  if (price === null) return { ok: false, error: 'Already at the top tier.' };
  const spendable = spendableCoins();
  if (spendable < price) {
    const locked = lockedCoins() > 0 ? ' (coins being sent are locked)' : '';
    return { ok: false, error: `Needs ${formatNumber(price - spendable)} more dart coins${locked}.` };
  }
  tiers[id]++;
  localStorage.setItem(TIERS_KEY, JSON.stringify(tiers));
  removeCoins(price);
  return { ok: true, tier: tiers[id], coins: spendableCoins() };
}

// ------------------------------------------------------------------ in-game badges

export interface Badge {
  icon: string;
  color: string;
  label: string;
}

/** What's active this game, for the HUD: every bought upgrade. */
export function activeBadges(tiers: Tiers): Badge[] {
  const stats = playerStats(tiers);
  return UPGRADES.filter((u) => tiers[u.id] > 0).map((u) => ({ icon: u.icon, color: u.color, label: u.badge(tiers[u.id], stats) }));
}
