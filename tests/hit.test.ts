import { describe, expect, it } from 'vitest';
import { findHit } from '../src/game/hit.ts';
import type { Monster } from '../src/game/types.ts';

const monster = (x: number, y: number, radius = 22) => ({ id: 1, kind: 'fast', x, y, radius, hp: 1 }) as Monster;

describe('findHit', () => {
  // Numbers from the game: shoulder at y 895, a dart appearing ~79 units out
  // along the throw, and a small monster parked 50 units above the shoulder.
  const shoulder = { x: 500, y: 895 };
  const spawn = { x: 500, y: 895 - 79 };
  const close = monster(500, 845);

  it('misses a monster between the shoulder and the hand when sweeping from the hand', () => {
    expect(findHit([close], { px: spawn.x, py: spawn.y, x: spawn.x, y: spawn.y - 30 })).toBeNull();
  });

  it('hits it when the first stretch is swept from the shoulder (as spawnDart does)', () => {
    expect(findHit([close], { px: shoulder.x, py: shoulder.y, x: spawn.x, y: spawn.y })).toBe(close);
  });

  it('picks the closest monster along the segment', () => {
    const near = monster(500, 700);
    const far = monster(500, 400);
    expect(findHit([far, near], { px: 500, py: 895, x: 500, y: 300 })).toBe(near);
  });

  it('a jumper in the air is hit at its body, not its shadow', () => {
    const jumper = { ...monster(500, 500, 28), kind: 'jumper', lift: 75 } as Monster;
    expect(findHit([jumper], { px: 300, py: 500, x: 700, y: 500 })).toBeNull(); // under it
    expect(findHit([jumper], { px: 300, py: 425, x: 700, y: 425 })).toBe(jumper);
  });

  it('ignores monsters still hidden above the screen', () => {
    expect(findHit([monster(500, -40)], { px: 500, py: 100, x: 500, y: -100 })).toBeNull();
  });
});
