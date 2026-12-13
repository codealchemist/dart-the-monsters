import { WORLD_H } from '../game/constants.ts';

/**
 * side: phone 2 extends phone 1's width; both players shoot "up".
 * stack: phones are placed top edge to top edge, players face each other.
 */
export type Layout = 'side' | 'stack';
export type Edge = 'left' | 'right' | 'top';
export type Role = 'host' | 'guest';

export interface LinkConfig {
  layout: Layout;
  /** side layout only: which side of the host phone 2 sits on */
  guestSide: 'left' | 'right';
}

/** The edge of my screen that touches the partner's screen. */
export function linkedEdge(cfg: LinkConfig, role: Role): Edge {
  if (cfg.layout === 'stack') return 'top';
  const hostEdge: Edge = cfg.guestSide;
  if (role === 'host') return hostEdge;
  return hostEdge === 'right' ? 'left' : 'right';
}

/** A dart in transit: position along the shared edge (0..1) and velocity in world units/s. */
export interface WireDart {
  p: number;
  vx: number;
  vy: number;
}

/** Which edge (if any) a point that left the screen crossed. */
export function exitedEdge(x: number, y: number, w: number): Edge | 'bottom' | null {
  if (y > WORLD_H) return 'bottom';
  if (x < 0) return 'left';
  if (x > w) return 'right';
  if (y < 0) return 'top';
  return null;
}

export function toWire(edge: Edge, x: number, y: number, vx: number, vy: number, w: number): WireDart {
  const p = edge === 'top' ? x / w : y / WORLD_H;
  return { p: Math.min(1, Math.max(0, p)), vx, vy };
}

/** Where a dart arriving on my linked edge enters my screen. */
export function fromWire(
  layout: Layout,
  edge: Edge,
  d: WireDart,
  w: number,
): { x: number; y: number; vx: number; vy: number } {
  if (layout === 'stack') {
    // Partner is rotated 180° relative to me: mirror x and reverse velocity.
    return { x: (1 - d.p) * w, y: 0, vx: -d.vx, vy: -d.vy };
  }
  return { x: edge === 'left' ? 0 : w, y: d.p * WORLD_H, vx: d.vx, vy: d.vy };
}

export type NetMsg =
  | { t: 'hello'; role: Role }
  | { t: 'start'; cfg: LinkConfig }
  | { t: 'dart'; d: WireDart }
  | { t: 'credit'; pts: number }
  | { t: 'wave'; n: number }
  | { t: 'cleared'; n: number }
  | { t: 'stats'; score: number; lives: number; health: number; over: boolean }
  | { t: 'restart' }
  | { t: 'ping'; at: number }
  | { t: 'pong'; at: number };
