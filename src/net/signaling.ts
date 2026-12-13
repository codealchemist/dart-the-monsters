/** Client for the /api/signal endpoint (Netlify Function backed by Netlify Blobs). */
const API = '/api/signal';

export type SignalKind = 'offer' | 'answer';

const url = (room: string, kind?: SignalKind) =>
  `${API}?room=${encodeURIComponent(room)}${kind ? `&kind=${kind}` : ''}`;

export async function putSignal(room: string, kind: SignalKind, data: unknown): Promise<void> {
  const res = await fetch(url(room, kind), {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (res.status === 409) throw new Error('This room already has two players.');
  if (!res.ok) throw new Error(`Signaling failed (${res.status})`);
}

export async function getSignal<T>(room: string, kind: SignalKind, signal?: AbortSignal): Promise<T | null> {
  const res = await fetch(url(room, kind), { cache: 'no-store', signal });
  if (res.status === 204 || res.status === 404) return null;
  if (!res.ok) throw new Error(`Signaling failed (${res.status})`);
  return (await res.json()) as T;
}

export async function deleteRoom(room: string): Promise<void> {
  await fetch(url(room), { method: 'DELETE' }).catch(() => {});
}

/** Polls until the blob exists, the signal aborts, or the timeout passes. */
export async function pollSignal<T>(
  room: string,
  kind: SignalKind,
  signal: AbortSignal,
  { interval = 1000, timeout = 10 * 60 * 1000 } = {},
): Promise<T> {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    try {
      const v = await getSignal<T>(room, kind, signal);
      if (v) return v;
    } catch (e) {
      if (signal.aborted) throw e;
      // transient network error: keep polling
    }
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error('Timed out waiting for the other player.');
}
