import type { HallEntry } from '../../shared/hall-of-fame.ts';
import { nameKey } from '../../shared/player-name.ts';

const API = '/api/scores';
const PENDING_KEY = 'dart-the-monsters:pending-score';

export interface SubmitResult {
  rank: number | null;
  /** the player's existing, better entry, when this score didn't beat it */
  best?: { rank: number; score: number };
  entries: HallEntry[];
}

type Submission = { name: string; score: number; wave: number };

const readPending = (): Submission | null => {
  try {
    return JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null') as Submission | null;
  } catch {
    return null;
  }
};

export async function fetchHall(): Promise<HallEntry[]> {
  const res = await fetch(API, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Couldn't load the hall of fame (${res.status}).`);
  return ((await res.json()) as { entries: HallEntry[] }).entries;
}

async function post(sub: Submission): Promise<SubmitResult> {
  const res = await fetch(API, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(sub),
  });
  const body = (await res.json().catch(() => ({}))) as Partial<SubmitResult> & { error?: string };
  if (res.status === 422 || res.status === 400 || res.status === 413) {
    // the server refused this score for good: don't keep retrying it
    throw Object.assign(new Error(body.error ?? 'Score rejected.'), { permanent: true });
  }
  if (!res.ok) throw new Error(body.error ?? `Couldn't save your score (${res.status}).`);
  return { rank: body.rank ?? null, best: body.best, entries: body.entries ?? [] };
}

/**
 * Sends a score. If the network fails (offline in the installed app), the score
 * is kept and sent next time with `flushPendingScore`.
 */
export async function submitScore(name: string, score: number, wave: number): Promise<SubmitResult> {
  const sub: Submission = { name, score: Math.floor(score), wave };
  try {
    const result = await post(sub);
    // A score still waiting from an earlier, offline game is only covered by
    // this one if it's the same player and no higher; otherwise send it too.
    const pending = readPending();
    if (pending && (nameKey(pending.name) !== nameKey(sub.name) || pending.score > sub.score)) void flushPendingScore();
    else localStorage.removeItem(PENDING_KEY);
    return result;
  } catch (e) {
    if (!(e as { permanent?: boolean }).permanent) {
      const prev = readPending();
      // keep the better of the two (a different player's waiting score is replaced)
      if (!prev || nameKey(prev.name) !== nameKey(sub.name) || prev.score < sub.score) localStorage.setItem(PENDING_KEY, JSON.stringify(sub));
    }
    throw e;
  }
}

export async function flushPendingScore(): Promise<void> {
  const sub = readPending();
  if (!sub) return;
  try {
    await post(sub);
    // don't drop a different score that was queued while this one was in flight
    if (localStorage.getItem(PENDING_KEY) === JSON.stringify(sub)) localStorage.removeItem(PENDING_KEY);
  } catch (e) {
    if ((e as { permanent?: boolean }).permanent) localStorage.removeItem(PENDING_KEY);
  }
}
