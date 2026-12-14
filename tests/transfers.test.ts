import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleTransfers, memoryTransferStore, sha256, type TransferStore } from '../server/transfers-core.ts';
import { TRANSFER_TTL } from '../shared/transfers.ts';
import { getOutgoing, lockedCoins } from '../src/game/outbox.ts';
import { addCoins, buy, getCoins, spendableCoins } from '../src/game/upgrades.ts';
import { acceptGift, cancelTransfer, declineGift, giftStatus, parseGift, sendCoins, settleTransfers } from '../src/net/transfers.ts';
import { memoryStorage } from './memory-storage.ts';

const T0 = Date.UTC(2026, 11, 13, 12);
const SENDER = 'sender-0123456789abcdef';
const ID = 'transfer-0123456789abcd';

const post = (body: unknown, store: TransferStore, now = T0) =>
  handleTransfers(new Request('http://x/api/transfers', { method: 'POST', body: JSON.stringify(body) }), store, now);

describe('transfers server', () => {
  let store: TransferStore;
  const create = async (amount = 500, now = T0) =>
    post({ action: 'create', sender: SENDER, senderKey: 'my-key', id: ID, secretHash: await sha256('the-secret'), amount, from: 'Alex' }, store, now);
  beforeEach(() => {
    store = memoryTransferStore();
  });

  it('keeps a transfer under its sender, with only hashes of the secrets', async () => {
    expect((await create()).status).toBe(201);
    const { value } = await store.read(`${SENDER}/${ID}`);
    expect(value).toMatchObject({ amount: 500, from: 'Alex', status: 'pending', expiresAt: T0 + TRANSFER_TTL });
    expect(JSON.stringify(value)).not.toContain('the-secret');
    expect(JSON.stringify(value)).not.toContain('my-key');
    // the public view has no hashes
    const view = await (await post({ action: 'status', sender: SENDER, id: ID }, store)).json();
    expect(view).toEqual({ amount: 500, from: 'Alex', status: 'pending', expiresAt: T0 + TRANSFER_TTL });
  });

  it('refuses bad amounts and a second create with the same id', async () => {
    for (const amount of [0, -5, 1.5, '10', 1e12]) expect((await create(amount as number)).status).toBe(422);
    expect((await create()).status).toBe(201);
    expect((await create()).status).toBe(409);
  });

  it('accepts once, and only with the secret', async () => {
    await create();
    expect((await post({ action: 'accept', sender: SENDER, id: ID, secret: 'wrong-secret' }, store)).status).toBe(403);
    const ok = await post({ action: 'accept', sender: SENDER, id: ID, secret: 'the-secret' }, store);
    expect(ok.status).toBe(200);
    expect((await ok.json()).status).toBe('accepted');
    expect((await post({ action: 'accept', sender: SENDER, id: ID, secret: 'the-secret' }, store)).status).toBe(409);
    // the sender can't take accepted coins back
    const revert = await post({ action: 'revert', sender: SENDER, id: ID, senderKey: 'my-key' }, store);
    expect((await revert.json()).status).toBe('accepted');
  });

  it('can no longer be accepted after 48 hours: it reads as reverted', async () => {
    await create();
    const late = T0 + TRANSFER_TTL;
    expect((await post({ action: 'accept', sender: SENDER, id: ID, secret: 'the-secret' }, store, late)).status).toBe(409);
    expect((await (await post({ action: 'status', sender: SENDER, id: ID }, store, late)).json()).status).toBe('reverted');
  });

  it('the receiver can decline and the sender can take it back, then nobody can accept', async () => {
    await create();
    expect((await post({ action: 'revert', sender: SENDER, id: ID, senderKey: 'not-mine' }, store)).status).toBe(403);
    expect((await post({ action: 'decline', sender: SENDER, id: ID, secret: 'the-secret' }, store)).status).toBe(200);
    expect((await post({ action: 'accept', sender: SENDER, id: ID, secret: 'the-secret' }, store)).status).toBe(409);
  });

  it('an accept and a revert at the same moment: only one wins', async () => {
    await create();
    const [a, r] = await Promise.all([
      post({ action: 'accept', sender: SENDER, id: ID, secret: 'the-secret' }, store),
      post({ action: 'revert', sender: SENDER, id: ID, senderKey: 'my-key' }, store),
    ]);
    const final = (await (await post({ action: 'status', sender: SENDER, id: ID }, store)).json()).status;
    expect([a.status, r.status].filter((s) => s === 200).length).toBe(1);
    expect(final).toBe(a.status === 200 ? 'accepted' : 'reverted');
  });

  it('unknown or malformed transfers are refused', async () => {
    expect((await post({ action: 'status', sender: SENDER, id: ID }, store)).status).toBe(404);
    expect((await post({ action: 'status', sender: '../x', id: ID }, store)).status).toBe(422);
  });
});

describe('sending coins between two devices', () => {
  const store = memoryTransferStore();
  const sender = memoryStorage();
  const receiver = memoryStorage();
  const as = (s: Storage) => vi.stubGlobal('localStorage', s);
  const linkOf = (url: string) => parseGift(new URL(url).search, new URL(url).hash)!;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
    vi.stubGlobal('location', { origin: 'https://dart.example' });
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) =>
      handleTransfers(new Request('http://x/api/transfers', init), store, Date.now()),
    );
    sender.clear();
    receiver.clear();
    as(sender);
    addCoins(1000);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('locks the coins, puts the secret only in the fragment, and moves them on accept', async () => {
    const url = await sendCoins(600, 'Alex');
    expect(url).toMatch(/^https:\/\/dart\.example\/\?gift=[\w-]+\.[\w-]+#[\w-]+$/);
    expect(new URL(url).search).not.toContain(linkOf(url).secret);
    expect(getCoins()).toBe(1000);
    expect(lockedCoins()).toBe(600);
    expect(spendableCoins()).toBe(400);
    // locked coins can't be sent again or spent
    await expect(sendCoins(401, 'Alex')).rejects.toThrow(/more coins than you have/);
    expect(buy('regen')).toMatchObject({ ok: false, error: expect.stringMatching(/locked/) });

    as(receiver);
    expect(await giftStatus(linkOf(url).sender, linkOf(url).id)).toMatchObject({ amount: 600, from: 'Alex', status: 'pending' });
    await acceptGift(linkOf(url));
    expect(getCoins()).toBe(600);
    await expect(acceptGift(linkOf(url))).rejects.toThrow(/Already accepted/);
    expect(getCoins()).toBe(600);

    as(sender);
    expect(await settleTransfers()).toEqual({ sent: 600, returned: 0 });
    expect(getCoins()).toBe(400);
    expect(getOutgoing()).toEqual([]);
  });

  it('unlocks the coins when the receiver declines', async () => {
    const url = await sendCoins(300, 'Alex');
    as(receiver);
    await declineGift(linkOf(url));
    as(sender);
    expect(await settleTransfers()).toEqual({ sent: 0, returned: 300 });
    expect([getCoins(), spendableCoins()]).toEqual([1000, 1000]);
  });

  it('unlocks the coins after 48 hours without an accept, and the link stops working', async () => {
    const url = await sendCoins(300, 'Alex');
    vi.setSystemTime(T0 + TRANSFER_TTL - 1);
    expect(await settleTransfers()).toEqual({ sent: 0, returned: 0 });
    expect(lockedCoins()).toBe(300);
    vi.setSystemTime(T0 + TRANSFER_TTL);
    as(receiver);
    await expect(acceptGift(linkOf(url))).rejects.toThrow(/expired/);
    as(sender);
    expect(await settleTransfers()).toEqual({ sent: 0, returned: 300 });
    expect(spendableCoins()).toBe(1000);
  });

  it('the sender can take a pending transfer back', async () => {
    const url = await sendCoins(250, 'Alex');
    await cancelTransfer(linkOf(url).id);
    expect(spendableCoins()).toBe(1000);
    as(receiver);
    await expect(acceptGift(linkOf(url))).rejects.toThrow();
  });

  it('keeps coins locked while the server cannot be reached', async () => {
    await sendCoins(250, 'Alex');
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('offline');
    });
    vi.setSystemTime(T0 + 3 * TRANSFER_TTL);
    expect(await settleTransfers()).toEqual({ sent: 0, returned: 0 });
    expect(lockedCoins()).toBe(250);
  });
});

describe('gift links', () => {
  it('reads the sender and id from the query and the secret from the fragment', () => {
    const a = 'a'.repeat(16);
    expect(parseGift(`?gift=${a}.${'b'.repeat(20)}`, `#${'c'.repeat(32)}`)).toEqual({ sender: a, id: 'b'.repeat(20), secret: 'c'.repeat(32) });
    expect(parseGift(`?gift=${a}.${'b'.repeat(20)}`, '')).toBeNull();
    expect(parseGift('?gift=short.x', `#${'c'.repeat(32)}`)).toBeNull();
  });
});
