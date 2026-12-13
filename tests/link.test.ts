import { describe, expect, it } from 'vitest';
import { exitedEdge, fromWire, linkedEdge, toWire } from '../src/net/link.ts';

describe('linkedEdge', () => {
  it('pairs side-by-side edges', () => {
    expect(linkedEdge({ layout: 'side', guestSide: 'right' }, 'host')).toBe('right');
    expect(linkedEdge({ layout: 'side', guestSide: 'right' }, 'guest')).toBe('left');
    expect(linkedEdge({ layout: 'side', guestSide: 'left' }, 'host')).toBe('left');
    expect(linkedEdge({ layout: 'side', guestSide: 'left' }, 'guest')).toBe('right');
  });
  it('uses the top edge for both phones when stacked', () => {
    expect(linkedEdge({ layout: 'stack', guestSide: 'right' }, 'host')).toBe('top');
    expect(linkedEdge({ layout: 'stack', guestSide: 'right' }, 'guest')).toBe('top');
  });
});

describe('dart transfer', () => {
  it('side by side keeps height and velocity, enters on the opposite edge', () => {
    const w = toWire('right', 601, 300, 900, -400, 600);
    expect(w.p).toBeCloseTo(0.3);
    expect(fromWire('side', 'left', w, 450)).toEqual({ x: 0, y: 300, vx: 900, vy: -400 });
  });
  it('stacked phones mirror x and reverse velocity', () => {
    const w = toWire('top', 150, -1, 200, -800, 600); // 25% from my left
    const e = fromWire('stack', 'top', w, 400);
    expect(e.x).toBeCloseTo(300); // 75% from their left
    expect(e.y).toBe(0);
    expect(e.vx).toBe(-200);
    expect(e.vy).toBe(800);
  });
  it('detects exited edges', () => {
    expect(exitedEdge(-1, 500, 600)).toBe('left');
    expect(exitedEdge(601, 500, 600)).toBe('right');
    expect(exitedEdge(300, -1, 600)).toBe('top');
    expect(exitedEdge(300, 1001, 600)).toBe('bottom');
    expect(exitedEdge(300, 500, 600)).toBeNull();
  });
});
