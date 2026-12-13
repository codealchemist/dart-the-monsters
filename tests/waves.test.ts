import { describe, expect, it } from 'vitest';
import { JUMPER_WAVE, pickKind, spawnTimes, waveConfig } from '../src/game/waves.ts';

describe('waves', () => {
  it('grow in count and speed', () => {
    for (let n = 1; n < 15; n++) {
      const a = waveConfig(n);
      const b = waveConfig(n + 1);
      expect(b.count).toBeGreaterThan(a.count);
      expect(b.speedMin).toBeGreaterThanOrEqual(a.speedMin);
      expect(b.speedMax).toBeGreaterThanOrEqual(a.speedMax);
      expect(a.speedMax).toBeGreaterThan(a.speedMin);
    }
  });
  it('brings in jumping monsters from wave 10', () => {
    expect(JUMPER_WAVE).toBe(10);
    expect(waveConfig(9).jumperChance).toBe(0);
    expect(waveConfig(10).jumperChance).toBeGreaterThan(0);
    // a roll past tanks and fast ones lands on a jumper, then on a plain blob
    const cfg = waveConfig(10);
    const past = cfg.tankChance + cfg.fastChance;
    expect(pickKind(cfg, () => past + 0.01)).toBe('jumper');
    expect(pickKind(cfg, () => past + cfg.jumperChance + 0.01)).toBe('blob');
    expect(pickKind(waveConfig(9), () => past + 0.01)).toBe('blob');
  });

  it('never gives the kinds more than the whole wave', () => {
    for (let n = 1; n <= 40; n++) {
      const c = waveConfig(n);
      expect(c.tankChance + c.fastChance + c.jumperChance).toBeLessThan(1);
    }
  });

  it('schedules every monster in order', () => {
    const cfg = waveConfig(5);
    const t = spawnTimes(cfg);
    expect(t).toHaveLength(cfg.count);
    expect([...t].sort((x, y) => x - y)).toEqual(t);
    expect(t[0]).toBeGreaterThanOrEqual(0);
  });
});
