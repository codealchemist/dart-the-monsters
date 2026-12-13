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
}

export function waveConfig(n: number): WaveConfig {
  const w = Math.max(1, Math.floor(n));
  const count = Math.round(5 + w * 3 + w * w * 0.2);
  const speedMin = Math.min(40 + (w - 1) * 8, 240);
  const speedMax = Math.min(75 + (w - 1) * 14, 400);
  const duration = Math.min(Math.max(5, 3 + count * 0.5), 24);
  const fastChance = w < 2 ? 0 : Math.min(0.1 + w * 0.03, 0.35);
  const tankChance = w < 4 ? 0 : Math.min(0.08 + (w - 4) * 0.03, 0.3);
  return { n: w, count, speedMin, speedMax, duration, fastChance, tankChance };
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
  return 'blob';
}

export const KIND_STATS: Record<MonsterKind, { radius: number; hp: number; speedMul: number; points: number }> = {
  blob: { radius: 30, hp: 1, speedMul: 1, points: 10 },
  fast: { radius: 22, hp: 1, speedMul: 1.35, points: 15 },
  tank: { radius: 42, hp: 3, speedMul: 0.7, points: 35 },
};
