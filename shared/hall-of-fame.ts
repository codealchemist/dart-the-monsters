import { KIND_STATS, waveConfig } from '../src/game/waves.ts';
import { nameKey, validatePlayerName } from './player-name.ts';

export const HALL_SIZE = 100;
export const MAX_WAVE = 500;

export interface HallEntry {
  name: string;
  score: number;
  wave: number;
  /** ms since epoch */
  at: number;
}

export type SubmissionResult = { ok: true; entry: Omit<HallEntry, 'at'> } | { ok: false; error: string };

/**
 * The most points a solo player can have by the end of `wave`: every monster a
 * tank (the most valuable kind) plus every wave-clear bonus. Scores above this
 * are impossible, so the server rejects them.
 */
export function maxScoreThroughWave(wave: number): number {
  let total = 0;
  const best = Math.max(...Object.values(KIND_STATS).map((k) => k.points));
  for (let w = 1; w <= wave; w++) {
    total += waveConfig(w).count * Math.round(best * (1 + (w - 1) * 0.15)) + 50 * w;
  }
  return total;
}

export function validateSubmission(body: unknown): SubmissionResult {
  if (!body || typeof body !== 'object') return { ok: false, error: 'Invalid request.' };
  const { name, score, wave } = body as Record<string, unknown>;
  const n = validatePlayerName(name);
  if (!n.ok) return n;
  if (typeof wave !== 'number' || !Number.isInteger(wave) || wave < 1 || wave > MAX_WAVE) {
    return { ok: false, error: 'Invalid wave.' };
  }
  if (typeof score !== 'number' || !Number.isInteger(score) || score < 1) {
    return { ok: false, error: 'Invalid score.' };
  }
  if (score > maxScoreThroughWave(wave)) return { ok: false, error: 'Score is not possible for that wave.' };
  return { ok: true, entry: { name: n.name, score, wave } };
}

/**
 * Adds an entry, keeping one row per player name (their best) and only the top
 * HALL_SIZE scores; lower scores rotate out as better ones arrive. Returns the
 * new list and the entry's 1-based rank, or null if it didn't make the board
 * (or the player already has a better score on it: then `best` is that entry's
 * rank and score).
 */
export function insertEntry(
  list: HallEntry[],
  entry: HallEntry,
): { list: HallEntry[]; rank: number | null; best?: { rank: number; score: number } } {
  const key = nameKey(entry.name);
  const index = list.findIndex((e) => nameKey(e.name) === key);
  const existing = list[index];
  if (existing && existing.score >= entry.score) return { list, rank: null, best: { rank: index + 1, score: existing.score } };
  const next = list.filter((e) => nameKey(e.name) !== key);
  next.push(entry);
  // higher score first; on ties the earlier score keeps its place
  next.sort((a, b) => b.score - a.score || a.at - b.at);
  const trimmed = next.slice(0, HALL_SIZE);
  const at = trimmed.indexOf(entry);
  return { list: trimmed, rank: at === -1 ? null : at + 1 };
}
