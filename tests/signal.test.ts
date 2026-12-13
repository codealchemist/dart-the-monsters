import { describe, expect, it } from 'vitest';
import { handleSignal, memoryStore, TTL_MS } from '../server/signal-core.ts';

const room = '3f2b8c1e-1a2b-4c3d-8e9f-0123456789ab';
const req = (method: string, q: string, body?: unknown) =>
  new Request(`http://x/api/signal?${q}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });

describe('signal handler', () => {
  it('stores and returns an offer, write-once', async () => {
    const s = memoryStore();
    expect((await handleSignal(req('GET', `room=${room}&kind=offer`), s)).status).toBe(204);
    expect((await handleSignal(req('PUT', `room=${room}&kind=offer`, { sdp: 'x' }), s)).status).toBe(201);
    const got = await handleSignal(req('GET', `room=${room}&kind=offer`), s);
    expect(await got.json()).toEqual({ sdp: 'x' });
    expect((await handleSignal(req('PUT', `room=${room}&kind=offer`, { sdp: 'y' }), s)).status).toBe(409);
  });
  it('rejects bad rooms and kinds', async () => {
    const s = memoryStore();
    expect((await handleSignal(req('GET', 'room=nope&kind=offer'), s)).status).toBe(400);
    expect((await handleSignal(req('GET', `room=${room}&kind=ice`), s)).status).toBe(400);
  });
  it('expires old signals and deletes rooms', async () => {
    const s = memoryStore();
    await handleSignal(req('PUT', `room=${room}&kind=answer`, { a: 1 }), s, 0);
    expect((await handleSignal(req('GET', `room=${room}&kind=answer`), s, TTL_MS + 1)).status).toBe(204);
    await handleSignal(req('PUT', `room=${room}&kind=answer`, { a: 1 }), s);
    await handleSignal(req('DELETE', `room=${room}`), s);
    expect((await handleSignal(req('GET', `room=${room}&kind=answer`), s)).status).toBe(204);
  });
});
