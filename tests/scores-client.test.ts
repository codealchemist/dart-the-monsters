import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPendingScore, submitScore } from '../src/net/scores.ts';

const PENDING_KEY = 'dart-the-monsters:pending-score';

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

const ok = () => new Response(JSON.stringify({ rank: 5, entries: [] }), { status: 201 });
const posted = (f: ReturnType<typeof vi.fn>) => f.mock.calls.map((c) => JSON.parse((c[1] as RequestInit).body as string).score);
const pending = () => JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null');

describe('pending hall-of-fame score', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage());
    fetchMock = vi.fn(async () => ok());
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('a lower score sent later does not throw away a higher waiting one', async () => {
    localStorage.setItem(PENDING_KEY, JSON.stringify({ name: 'Alex', score: 5000, wave: 9 }));
    await submitScore('Alex', 300, 2);
    await vi.waitFor(() => expect(pending()).toBeNull());
    expect(posted(fetchMock)).toEqual([300, 5000]);
  });

  it("another player's waiting score is still sent", async () => {
    localStorage.setItem(PENDING_KEY, JSON.stringify({ name: 'Sam', score: 100, wave: 1 }));
    await submitScore('Alex', 300, 2);
    await vi.waitFor(() => expect(pending()).toBeNull());
    expect(posted(fetchMock)).toEqual([300, 100]);
  });

  it('a higher score sent now covers the waiting one', async () => {
    localStorage.setItem(PENDING_KEY, JSON.stringify({ name: 'alex', score: 200, wave: 2 }));
    await submitScore('Alex', 300, 2);
    expect(pending()).toBeNull();
    expect(posted(fetchMock)).toEqual([300]);
  });

  it('offline: keeps the better of two scores from the same player', async () => {
    fetchMock.mockRejectedValue(new TypeError('offline'));
    await expect(submitScore('Alex', 300, 2)).rejects.toThrow();
    await expect(submitScore('Alex', 100, 1)).rejects.toThrow();
    expect(pending().score).toBe(300);
    fetchMock.mockImplementation(async () => ok());
    await flushPendingScore();
    expect(pending()).toBeNull();
  });
});
