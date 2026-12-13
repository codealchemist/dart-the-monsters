/**
 * The daily limit: only the first PAID_GAMES games of each day (local time)
 * pay dart coins. A game takes one of those slots when it clears its first
 * wave (a game lost in wave 1 doesn't use one up), and then pays for every
 * wave it clears. It keeps a long session from buying everything at once and
 * gives a reason to come back tomorrow.
 */

export const PAID_GAMES = 3;

const KEY = 'dart-the-monsters:daily';

/** A local calendar day: 2026-12-13. */
export const dayOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Games that took a paid slot today. */
export function paidGamesToday(now = new Date()): number {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { day?: unknown; games?: unknown } | null;
    if (v && v.day === dayOf(now) && typeof v.games === 'number' && Number.isInteger(v.games) && v.games > 0) return v.games;
  } catch {
    // corrupt: a fresh day
  }
  return 0;
}

/** Paid games still left today. */
export const paidGamesLeft = (now = new Date()) => Math.max(0, PAID_GAMES - paidGamesToday(now));

/** Takes one of today's paid slots for a game; false when they're all used up. */
export function claimPaidGame(now = new Date()): boolean {
  const used = paidGamesToday(now);
  if (used >= PAID_GAMES) return false;
  localStorage.setItem(KEY, JSON.stringify({ day: dayOf(now), games: used + 1 }));
  return true;
}
