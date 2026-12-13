import { describe, expect, it } from 'vitest';
import { chargedSpeed, DART, WORLD_H } from '../src/game/constants.ts';

const reach = (charge: number) => chargedSpeed(charge) / DART.drag;

describe('keyboard throw charge', () => {
  it('a tap still throws, about halfway up the screen', () => {
    expect(chargedSpeed(0)).toBe(DART.minSpeed);
    expect(reach(0)).toBeGreaterThan(WORLD_H * 0.4);
    expect(reach(0)).toBeLessThan(WORLD_H * 0.6);
  });
  it('a full charge reaches just past the top', () => {
    expect(reach(1)).toBeCloseTo(WORLD_H * 1.3);
  });
  it('grows with the hold and clamps', () => {
    expect(reach(0.5)).toBeGreaterThan(reach(0.25));
    expect(chargedSpeed(2)).toBe(chargedSpeed(1));
    expect(chargedSpeed(-1)).toBe(chargedSpeed(0));
  });
});
