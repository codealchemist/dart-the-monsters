/**
 * Transport-agnostic WebRTC signaling handler.
 *
 * Signals are tiny JSON blobs keyed by `<room-guid>/<kind>`, where kind is
 * "offer" (written by the host) or "answer" (written by the guest). We use
 * non-trickle ICE, so each side writes exactly one blob containing its full SDP.
 *
 * Used by the Netlify Function (backed by Netlify Blobs) and by the Vite dev
 * server middleware (backed by an in-memory Map).
 */

export interface SignalStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

export const ROOM_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const KINDS = ['offer', 'answer'] as const;
export type SignalKind = (typeof KINDS)[number];
export const MAX_BODY = 32 * 1024;
export const TTL_MS = 15 * 60 * 1000;

interface Stored {
  at: number;
  data: unknown;
}

/** "Not there yet" is a normal answer while polling, so use 204 rather than a noisy 404. */
const empty = () => new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

export async function handleSignal(req: Request, store: SignalStore, now = Date.now()): Promise<Response> {
  const url = new URL(req.url);
  const room = url.searchParams.get('room') ?? '';
  if (!ROOM_RE.test(room)) return json(400, { error: 'invalid room' });
  const roomKey = room.toLowerCase();

  if (req.method === 'DELETE') {
    await Promise.all(KINDS.map((k) => store.delete(`${roomKey}/${k}`)));
    return json(200, { ok: true });
  }

  const kind = url.searchParams.get('kind') as SignalKind | null;
  if (!kind || !KINDS.includes(kind)) return json(400, { error: 'invalid kind' });
  const key = `${roomKey}/${kind}`;

  if (req.method === 'GET') {
    const raw = await store.get(key);
    if (!raw) return empty();
    let stored: Stored;
    try {
      stored = JSON.parse(raw) as Stored;
    } catch {
      await store.delete(key);
      return empty();
    }
    if (now - stored.at > TTL_MS) {
      await store.delete(key);
      return empty();
    }
    return json(200, stored.data);
  }

  if (req.method === 'PUT' || req.method === 'POST') {
    const text = await req.text();
    if (text.length > MAX_BODY) return json(413, { error: 'too large' });
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return json(400, { error: 'invalid json' });
    }
    if (!data || typeof data !== 'object') return json(400, { error: 'invalid body' });
    // Each signal is write-once so a second guest cannot hijack a room.
    const existing = await store.get(key);
    if (existing) {
      try {
        if (now - (JSON.parse(existing) as Stored).at <= TTL_MS) return json(409, { error: 'already set' });
      } catch {
        /* overwrite corrupt entry */
      }
    }
    await store.set(key, JSON.stringify({ at: now, data } satisfies Stored));
    return json(201, { ok: true });
  }

  return json(405, { error: 'method not allowed' });
}

/** In-memory store for local development and tests. */
export function memoryStore(): SignalStore {
  const m = new Map<string, string>();
  return {
    get: async (k) => m.get(k) ?? null,
    set: async (k, v) => void m.set(k, v),
    delete: async (k) => void m.delete(k),
  };
}
