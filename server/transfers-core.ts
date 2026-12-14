/**
 * Dart coin transfers between players, independent of where it runs.
 *
 * A transfer is stored under its sender (`<senderId>/<id>`), so each player's
 * transfers stay apart. The link carries the sender and id in its query and a
 * secret in its fragment: the server keeps only the secret's SHA-256, so
 * reading the store doesn't let anyone accept a transfer. Writes are
 * conditional on the blob's ETag, so accepting and reverting can't both win.
 *
 * Coins live on the player's device: the sender locks them locally while the
 * transfer is pending, removes them once it's accepted, and unlocks them when
 * it's reverted (refused, or not accepted within TRANSFER_TTL).
 */

import { validatePlayerName } from '../shared/player-name.ts';
import { MAX_SENDS, MAX_TRANSFER, TRANSFER_TTL } from '../shared/transfers.ts';

export type TransferStatus = 'pending' | 'accepted' | 'reverted';

export interface Transfer {
  amount: number;
  from: string;
  /** who it's for, as the sender named them (optional) */
  to?: string;
  status: TransferStatus;
  createdAt: number;
  expiresAt: number;
  /** hex SHA-256 of the link's secret */
  secretHash: string;
  /** hex SHA-256 of the sender's own key, needed to take it back */
  senderHash: string;
}

/**
 * One per player id (`<senderId>/owner`): the first sender key used with that
 * id, so nobody else can create transfers under it, and when its recent
 * transfers were created, for MAX_SENDS.
 */
export interface Owner {
  keyHash: string;
  sends: number[];
}

/** Blobs by key. Values are whatever was stored: the handler checks them. */
export interface TransferStore {
  read(key: string): Promise<{ value: unknown; etag: string | null }>;
  /** Writes only if unchanged since `etag` was read (null: only if it doesn't exist yet). */
  write(key: string, value: Transfer | Owner, etag: string | null): Promise<boolean>;
}

/** player and transfer ids, and sender keys: what randomToken() makes */
const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;
const SECRET = /^[A-Za-z0-9_-]{16,128}$/;
const HASH = /^[0-9a-f]{64}$/;
const ACTIONS = new Set(['create', 'status', 'accept', 'decline', 'revert']);
const MAX_BODY = 2 * 1024;
const RETRIES = 5;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export async function sha256(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const isInt = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const match = (re: RegExp, v: unknown): v is string => typeof v === 'string' && re.test(v);

/** Never trust what's stored either: a malformed transfer counts as missing. */
function asTransfer(v: unknown): Transfer | null {
  const t = v as Transfer;
  return !!t &&
    typeof t === 'object' &&
    isInt(t.amount, 1, MAX_TRANSFER) &&
    typeof t.from === 'string' &&
    (t.to === undefined || typeof t.to === 'string') &&
    (t.status === 'pending' || t.status === 'accepted' || t.status === 'reverted') &&
    isTime(t.createdAt) &&
    isTime(t.expiresAt) &&
    match(HASH, t.secretHash) &&
    match(HASH, t.senderHash)
    ? t
    : null;
}

function asOwner(v: unknown): Owner | null {
  const o = v as Owner;
  return !!o && typeof o === 'object' && match(HASH, o.keyHash) && Array.isArray(o.sends) && o.sends.every(isTime) ? o : null;
}

/** What anyone may see: no hashes. A pending transfer past its time reads as reverted. */
function view(t: Transfer, now: number) {
  const status = t.status === 'pending' && now >= t.expiresAt ? 'reverted' : t.status;
  return { amount: t.amount, from: t.from, ...(t.to ? { to: t.to } : {}), status, expiresAt: t.expiresAt };
}

/** An optional name: empty means none; otherwise the player-name rules. */
function optionalName(v: unknown): { ok: true; name?: string } | { ok: false; error: string } {
  if (v === undefined || v === null || v === '') return { ok: true };
  return validatePlayerName(v);
}

/**
 * Claims one of the sender's MAX_SENDS slots, binding the player id to its
 * first sender key. Returns an error response, or null when the slot is taken.
 */
async function claimSend(store: TransferStore, sender: string, keyHash: string, now: number): Promise<Response | null> {
  const key = `${sender}/owner`;
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    const { value, etag } = await store.read(key);
    const owner = etag ? asOwner(value) : null;
    if (owner && owner.keyHash !== keyHash) return json(403, { error: 'Those coins belong to another player.' });
    const sends = (owner?.sends ?? []).filter((at) => now - at < TRANSFER_TTL);
    if (sends.length >= MAX_SENDS) {
      return json(429, { error: `You can send coins ${MAX_SENDS} times every 48 hours. Try again later.` });
    }
    if (await store.write(key, { keyHash, sends: [...sends, now] }, etag)) return null;
  }
  return json(503, { error: 'Busy. Try again.' });
}

/**
 * POST /api/transfers with JSON `{ action, ... }`:
 * - create: `{ sender, senderKey, id, secretHash, amount, from?, to? }` → 201 (names: player-name rules)
 * - status: `{ sender, id }` → the public view (for the receiver's page and the sender's check)
 * - accept: `{ sender, id, secret }` → 200 once, then 409
 * - decline: `{ sender, id, secret }` → the receiver turns it down: reverted
 * - revert: `{ sender, id, senderKey }` → the sender takes a pending transfer back
 *
 * Everything is checked here: nothing the browser says is trusted. What the
 * server can't check is a sender's balance, which lives on their device; amounts
 * are capped (MAX_TRANSFER) and so is how often a player id sends (MAX_SENDS).
 */
export async function handleTransfers(req: Request, store: TransferStore, now = Date.now()): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  if (!(req.headers.get('content-type') ?? '').includes('application/json')) return json(415, { error: 'Send JSON.' });
  const text = await req.text();
  if (text.length > MAX_BODY) return json(413, { error: 'Request too large.' });
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return json(400, { error: 'Invalid JSON.' });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return json(400, { error: 'Send a JSON object.' });
  const b = parsed as Record<string, unknown>;
  if (typeof b.action !== 'string' || !ACTIONS.has(b.action)) return json(400, { error: 'Unknown action.' });
  if (!match(TOKEN, b.sender) || !match(TOKEN, b.id)) return json(422, { error: 'Unknown transfer.' });
  const key = `${b.sender}/${b.id}`;

  if (b.action === 'create') {
    if (!match(TOKEN, b.senderKey) || !match(HASH, b.secretHash)) return json(422, { error: 'Invalid transfer.' });
    if (!isInt(b.amount, 1, MAX_TRANSFER)) return json(422, { error: `Send between 1 and ${MAX_TRANSFER.toLocaleString('en')} coins.` });
    const from = optionalName(b.from);
    if (!from.ok) return json(422, { error: `Your name: ${from.error}` });
    const to = optionalName(b.to);
    if (!to.ok) return json(422, { error: `Receiver's name: ${to.error}` });
    const senderHash = await sha256(b.senderKey);
    const refused = await claimSend(store, b.sender, senderHash, now);
    if (refused) return refused;
    const t: Transfer = {
      amount: b.amount,
      from: from.name ?? 'A player',
      ...(to.name ? { to: to.name } : {}),
      status: 'pending',
      createdAt: now,
      expiresAt: now + TRANSFER_TTL,
      secretHash: b.secretHash,
      senderHash,
    };
    if (!(await store.write(key, t, null))) return json(409, { error: 'That transfer already exists.' });
    return json(201, view(t, now));
  }

  const { value, etag } = await store.read(key);
  const t = etag ? asTransfer(value) : null;
  if (!t || !etag) return json(404, { error: 'Unknown transfer.' });

  if (b.action === 'status') return json(200, view(t, now));

  if (b.action === 'accept' || b.action === 'decline') {
    if (!match(SECRET, b.secret) || (await sha256(b.secret)) !== t.secretHash) return json(403, { error: 'This link is not valid.' });
    const v = view(t, now);
    if (v.status !== 'pending') {
      return json(409, { error: v.status === 'accepted' ? 'Already accepted.' : 'This transfer was cancelled or has expired.', ...v });
    }
    const status: TransferStatus = b.action === 'accept' ? 'accepted' : 'reverted';
    if (!(await store.write(key, { ...t, status }, etag))) return json(409, { error: 'Try again.' });
    return json(200, { ...v, status });
  }

  // revert
  if (!match(TOKEN, b.senderKey) || (await sha256(b.senderKey)) !== t.senderHash) return json(403, { error: 'Not your transfer.' });
  if (t.status !== 'pending') return json(200, view(t, now)); // accepted stays accepted
  if (!(await store.write(key, { ...t, status: 'reverted' }, etag))) return json(409, { error: 'Try again.' });
  return json(200, { ...view(t, now), status: 'reverted' });
}

/** In-memory store for local development and tests. */
export function memoryTransferStore(): TransferStore {
  const data = new Map<string, { value: unknown; version: number }>();
  return {
    read: async (key) => {
      const e = data.get(key);
      return e ? { value: structuredClone(e.value), etag: String(e.version) } : { value: null, etag: null };
    },
    write: async (key, value, etag) => {
      const e = data.get(key);
      if ((e === undefined) !== (etag === null) || (e && etag !== String(e.version))) return false;
      data.set(key, { value: structuredClone(value), version: (e?.version ?? 0) + 1 });
      return true;
    },
  };
}
