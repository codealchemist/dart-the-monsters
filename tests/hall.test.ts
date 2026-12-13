import { describe, expect, it } from 'vitest';
import { HALL_SIZE, insertEntry, maxScoreThroughWave, validateSubmission, type HallEntry } from '../shared/hall-of-fame.ts';
import { handleScores, memoryHallStore } from '../server/scores-core.ts';

const e = (name: string, score: number, at = 0): HallEntry => ({ name, score, wave: 3, at });

describe('insertEntry', () => {
  it('ranks by score and keeps only the top entries', () => {
    let list: HallEntry[] = [];
    for (let i = 1; i <= HALL_SIZE + 20; i++) list = insertEntry(list, e(`P${i}`, i * 10, i)).list;
    expect(list).toHaveLength(HALL_SIZE);
    expect(list[0].score).toBe((HALL_SIZE + 20) * 10);
    expect(list.at(-1)!.score).toBe(210); // the 20 lowest rotated out
    expect(insertEntry(list, e('Low', 5)).rank).toBeNull();
    expect(insertEntry(list, e('Top', 99999)).rank).toBe(1);
  });
  it('keeps one row per name (case-insensitive), with the best score', () => {
    let list = insertEntry([], e('Brave Worm', 100)).list;
    expect(insertEntry(list, e('brave worm', 50))).toMatchObject({ rank: null, best: { rank: 1, score: 100 } });
    list = insertEntry(list, e('BRAVE WORM', 300)).list;
    expect(list).toEqual([e('BRAVE WORM', 300)]);
  });
  it("reports the player's better entry when a lower score doesn't replace it", () => {
    const list = [e('A', 900), e('B', 500), e('C', 300)];
    expect(insertEntry(list, e('b', 100))).toMatchObject({ rank: null, best: { rank: 2, score: 500 } });
    expect(insertEntry(list, e('Z', 1)).best).toBeUndefined();
  });
  it('breaks ties by who scored first', () => {
    let list = insertEntry([], e('A', 100, 1)).list;
    const r = insertEntry(list, e('B', 100, 2));
    list = r.list;
    expect(r.rank).toBe(2);
    expect(list.map((x) => x.name)).toEqual(['A', 'B']);
  });
});

describe('validateSubmission', () => {
  it('accepts a plausible score and normalizes the name', () => {
    expect(validateSubmission({ name: ' Fast  Cat ', score: 120, wave: 2 })).toEqual({ ok: true, entry: { name: 'Fast Cat', score: 120, wave: 2 } });
  });
  it('rejects impossible or malformed scores', () => {
    for (const b of [
      null, 'x', {},
      { name: 'Fast Cat', score: maxScoreThroughWave(1) + 1, wave: 1 },
      { name: 'Fast Cat', score: 1.5, wave: 1 },
      { name: 'Fast Cat', score: -5, wave: 1 },
      { name: 'Fast Cat', score: 10, wave: 0 },
      { name: 'Fast Cat', score: 10, wave: 9999 },
      { name: 'Fast Cat', score: '10', wave: 1 },
      { name: '<b>', score: 10, wave: 1 },
    ]) expect(validateSubmission(b).ok, JSON.stringify(b)).toBe(false);
  });
});

const post = (body: unknown, type = 'application/json') =>
  new Request('http://x/api/scores', { method: 'POST', headers: { 'content-type': type }, body: typeof body === 'string' ? body : JSON.stringify(body) });

describe('scores handler', () => {
  it('stores scores and returns the rank', async () => {
    const store = memoryHallStore();
    const r1 = await handleScores(post({ name: 'Fast Cat', score: 100, wave: 2 }), store, 1);
    expect(r1.status).toBe(201);
    expect((await r1.json()).rank).toBe(1);
    const r2 = await handleScores(post({ name: 'Brave Worm', score: 200, wave: 2 }), store, 2);
    expect((await r2.json()).rank).toBe(1);
    const list = await (await handleScores(new Request('http://x/api/scores'), store)).json();
    expect(list.entries.map((x: HallEntry) => x.name)).toEqual(['Brave Worm', 'Fast Cat']);
  });
  it('rejects bad requests', async () => {
    const store = memoryHallStore();
    expect((await handleScores(post({ name: 'x', score: 1, wave: 1 }), store)).status).toBe(422);
    expect((await handleScores(post('{nope'), store)).status).toBe(400);
    expect((await handleScores(post({}, 'text/plain'), store)).status).toBe(415);
    expect((await handleScores(post('x'.repeat(5000)), store)).status).toBe(413);
    expect((await handleScores(new Request('http://x/api/scores', { method: 'DELETE' }), store)).status).toBe(405);
  });
  it('does not lose scores submitted at the same time', async () => {
    const store = memoryHallStore();
    const res = await Promise.all(
      Array.from({ length: 5 }, (_, i) => handleScores(post({ name: `Player ${i}`, score: 10 + i, wave: 1 }), store, i)),
    );
    expect(res.every((r) => r.status === 201)).toBe(true);
    const list = await (await handleScores(new Request('http://x/api/scores'), store)).json();
    expect(list.entries).toHaveLength(5);
  });
});
