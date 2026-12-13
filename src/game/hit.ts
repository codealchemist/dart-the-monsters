import { ATTACK_Y } from './constants.ts';
import type { Dart, Monster } from './types.ts';

/** Pseudo-perspective: monsters look (and hit) smaller near the top of the screen. */
export const persp = (y: number) => 0.55 + 0.45 * Math.min(1, Math.max(0, y / ATTACK_Y));

/** Where a monster's body is: above its ground position while a jumper is in the air. */
export const bodyY = (m: Pick<Monster, 'y' | 'lift'>) => m.y - (m.lift ?? 0);

/**
 * Swept collision: the closest monster whose circle intersects the dart's
 * segment from (px, py) to (x, y), so fast darts can't tunnel through.
 */
export function findHit(monsters: readonly Monster[], d: Pick<Dart, 'x' | 'y' | 'px' | 'py'>): Monster | null {
  const sx = d.x - d.px;
  const sy = d.y - d.py;
  const len2 = sx * sx + sy * sy || 1;
  let best: Monster | null = null;
  let bestT = Infinity;
  for (const m of monsters) {
    if (m.y < -m.radius) continue; // still hidden above the screen
    const r = m.radius * persp(m.y) + 5;
    const my = bodyY(m);
    const t = Math.min(1, Math.max(0, ((m.x - d.px) * sx + (my - d.py) * sy) / len2));
    const cx = d.px + sx * t - m.x;
    const cy = d.py + sy * t - my;
    if (cx * cx + cy * cy <= r * r && t < bestT) {
      bestT = t;
      best = m;
    }
  }
  return best;
}
