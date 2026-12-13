import type { MonsterKind } from './types.ts';

export interface WaveConfig {
  n: number;
  count: number;
  speedMin: number;
  speedMax: number;
  /** seconds over which the wave's monsters spawn */
  duration: number;
  fastChance: number;
  tankChance: number;
  jumperChance: number;
}

/** Jumping monsters show up from this wave on. */
export const JUMPER_WAVE = 10;

export function waveConfig(n: number): WaveConfig {
  const w = Math.max(1, Math.floor(n));
  const count = Math.round(5 + w * 3 + w * w * 0.2);
  const speedMin = Math.min(40 + (w - 1) * 8, 240);
  const speedMax = Math.min(75 + (w - 1) * 14, 400);
  const duration = Math.min(Math.max(5, 3 + count * 0.5), 24);
  const fastChance = w < 2 ? 0 : Math.min(0.1 + w * 0.03, 0.35);
  const tankChance = w < 4 ? 0 : Math.min(0.08 + (w - 4) * 0.03, 0.3);
  const jumperChance = w < JUMPER_WAVE ? 0 : Math.min(0.15 + (w - JUMPER_WAVE) * 0.03, 0.25);
  return { n: w, count, speedMin, speedMax, duration, fastChance, tankChance, jumperChance };
}

/** Sorted spawn times: evenly spread with jitter so monsters arrive in loose clusters. */
export function spawnTimes(cfg: WaveConfig, rnd: () => number = Math.random): number[] {
  const step = cfg.duration / cfg.count;
  const times: number[] = [];
  for (let i = 0; i < cfg.count; i++) times.push(Math.max(0, i * step + (rnd() - 0.5) * step * 1.6));
  return times.sort((a, b) => a - b);
}

export function pickKind(cfg: WaveConfig, rnd: () => number = Math.random): MonsterKind {
  const r = rnd();
  if (r < cfg.tankChance) return 'tank';
  if (r < cfg.tankChance + cfg.fastChance) return 'fast';
  if (r < cfg.tankChance + cfg.fastChance + cfg.jumperChance) return 'jumper';
  return 'blob';
}

/** Average points per monster in a wave, by its kind mix. */
export function averagePoints(cfg: WaveConfig): number {
  const blob = 1 - cfg.tankChance - cfg.fastChance - cfg.jumperChance;
  return (
    cfg.tankChance * KIND_STATS.tank.points +
    cfg.fastChance * KIND_STATS.fast.points +
    cfg.jumperChance * KIND_STATS.jumper.points +
    blob * KIND_STATS.blob.points
  );
}

/**
 * Jumpers move in hops: they crouch on the ground, then leap forward and to
 * the side, high enough that a dart aimed at their shadow flies under them.
 */
export const HOP = { ground: 0.55, air: 0.5, height: 75, side: 110 } as const;

export const KIND_STATS: Record<MonsterKind, { radius: number; hp: number; speedMul: number; points: number }> = {
  blob: { radius: 30, hp: 1, speedMul: 1, points: 10 },
  fast: { radius: 22, hp: 1, speedMul: 1.35, points: 15 },
  tank: { radius: 42, hp: 3, speedMul: 0.7, points: 35 },
  jumper: { radius: 28, hp: 1, speedMul: 1.1, points: 15 },
};
