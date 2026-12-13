import type { HallEntry } from '../../shared/hall-of-fame.ts';

const API = '/api/scores';
const PENDING_KEY = 'dart-the-monsters:pending-score';

export interface SubmitResult {
  rank: number | null;
  entries: HallEntry[];
}

export async function fetchHall(): Promise<HallEntry[]> {
  const res = await fetch(API, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Couldn't load the hall of fame (${res.status}).`);
  return ((await res.json()) as { entries: HallEntry[] }).entries;
}

async function post(sub: { name: string; score: number; wave: number }): Promise<SubmitResult> {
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
  return { rank: body.rank ?? null, entries: body.entries ?? [] };
}

/**
 * Sends a score. If the network fails (offline in the installed app), the score
 * is kept and sent next time with `flushPendingScore`.
 */
export async function submitScore(name: string, score: number, wave: number): Promise<SubmitResult> {
  const sub = { name, score: Math.floor(score), wave };
  try {
    const result = await post(sub);
    localStorage.removeItem(PENDING_KEY);
    return result;
  } catch (e) {
    if (!(e as { permanent?: boolean }).permanent) {
      const prev = JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null') as typeof sub | null;
      if (!prev || prev.score < sub.score) localStorage.setItem(PENDING_KEY, JSON.stringify(sub));
    }
    throw e;
  }
}

export async function flushPendingScore(): Promise<void> {
  const raw = localStorage.getItem(PENDING_KEY);
  if (!raw) return;
  try {
    const sub = JSON.parse(raw) as { name: string; score: number; wave: number };
    await post(sub);
    localStorage.removeItem(PENDING_KEY);
  } catch (e) {
    if ((e as { permanent?: boolean }).permanent) localStorage.removeItem(PENDING_KEY);
  }
}
