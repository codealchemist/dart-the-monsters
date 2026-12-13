import { describe, expect, it } from 'vitest';
import { spawnTimes, waveConfig } from '../src/game/waves.ts';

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
  it('schedules every monster in order', () => {
    const cfg = waveConfig(5);
    const t = spawnTimes(cfg);
    expect(t).toHaveLength(cfg.count);
    expect([...t].sort((x, y) => x - y)).toEqual(t);
    expect(t[0]).toBeGreaterThanOrEqual(0);
  });
});
