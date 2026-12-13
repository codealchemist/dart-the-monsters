/**
 * Lifetime player stats, kept on this device. A game adds to them as it goes
 * (each cleared wave, and when it ends), so leaving or closing mid-game still
 * counts what was done.
 */

export interface PlayerStats {
  games: number;
  /** highest wave reached (the one you were on, cleared or not) */
  bestWave: number;
  /** most monsters killed in one game */
  mostKills: number;
  /** monsters killed in all games */
  kills: number;
  /** your darts thrown, and how many of them hit a monster */
  thrown: number;
  hits: number;
  /** most darts in a row that hit */
  bestStreak: number;
  /** dart coins earned in all games */
  coins: number;
}

/** One game's numbers so far. */
export type GameTally = Omit<PlayerStats, 'games' | 'bestWave' | 'mostKills'> & { wave: number };

export const NO_STATS: PlayerStats = { games: 0, bestWave: 0, mostKills: 0, kills: 0, thrown: 0, hits: 0, bestStreak: 0, coins: 0 };
export const NO_TALLY: GameTally = { wave: 0, kills: 0, thrown: 0, hits: 0, bestStreak: 0, coins: 0 };

const KEY = 'dart-the-monsters:stats';

export function getStats(): PlayerStats {
  const out = { ...NO_STATS };
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Record<string, unknown> | null;
    for (const k of Object.keys(out) as (keyof PlayerStats)[]) {
      const n = v?.[k];
      if (typeof n === 'number' && Number.isInteger(n) && n > 0) out[k] = n;
    }
  } catch {
    // corrupt: start over
  }
  return out;
}

/**
 * Adds a game's progress: `now` is its tally so far, `saved` the part already
 * added (NO_TALLY for a game not counted yet, which also counts the game).
 */
export function addGame(saved: GameTally, now: GameTally): PlayerStats {
  const s = getStats();
  if (saved === NO_TALLY) s.games++;
  s.kills += now.kills - saved.kills;
  s.thrown += now.thrown - saved.thrown;
  s.hits += now.hits - saved.hits;
  s.coins += now.coins - saved.coins;
  s.mostKills = Math.max(s.mostKills, now.kills);
  s.bestWave = Math.max(s.bestWave, now.wave);
  s.bestStreak = Math.max(s.bestStreak, now.bestStreak);
  localStorage.setItem(KEY, JSON.stringify(s));
  return s;
}

/** Share of darts that hit, 0..1 (0 before any throw). */
export const accuracy = (s: Pick<PlayerStats, 'thrown' | 'hits'>) => (s.thrown ? s.hits / s.thrown : 0);
