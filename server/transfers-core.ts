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

import { MAX_TRANSFER, TRANSFER_TTL } from '../shared/transfers.ts';

export type TransferStatus = 'pending' | 'accepted' | 'reverted';

export interface Transfer {
  amount: number;
  from: string;
  status: TransferStatus;
  createdAt: number;
  expiresAt: number;
  /** hex SHA-256 of the link's secret */
  secretHash: string;
  /** hex SHA-256 of the sender's own key, needed to read or revert it */
  senderHash: string;
}

export interface TransferStore {
  read(key: string): Promise<{ value: Transfer | null; etag: string | null }>;
  /** Writes only if unchanged since `etag` was read (null: only if it doesn't exist yet). */
  write(key: string, value: Transfer, etag: string | null): Promise<boolean>;
}

const ID = /^[A-Za-z0-9_-]{16,64}$/;
const MAX_BODY = 2 * 1024;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export async function sha256(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** What anyone may see: no hashes. A pending transfer past its time reads as reverted. */
function view(t: Transfer, now: number) {
  const status = t.status === 'pending' && now >= t.expiresAt ? 'reverted' : t.status;
  return { amount: t.amount, from: t.from, status, expiresAt: t.expiresAt };
}

const str = (v: unknown, max = 64) => (typeof v === 'string' && v.length <= max ? v : null);

/**
 * POST /api/transfers with `{ action, ... }`:
 * - create: `{ sender, senderKey, id, secretHash, amount, from }` → 201
 * - status: `{ sender, id }` → the public view (for the receiver's page and the sender's check)
 * - accept: `{ sender, id, secret }` → 200 once, then 409
 * - decline: `{ sender, id, secret }` → the receiver turns it down: reverted
 * - revert: `{ sender, id, senderKey }` → the sender takes a pending transfer back
 */
export async function handleTransfers(req: Request, store: TransferStore, now = Date.now()): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const text = await req.text();
  if (text.length > MAX_BODY) return json(413, { error: 'Request too large.' });
  let b: Record<string, unknown>;
  try {
    b = JSON.parse(text);
  } catch {
    return json(400, { error: 'Invalid JSON.' });
  }
  const sender = str(b.sender);
  const id = str(b.id);
  if (!sender || !id || !ID.test(sender) || !ID.test(id)) return json(422, { error: 'Unknown transfer.' });
  const key = `${sender}/${id}`;

  if (b.action === 'create') {
    const senderKey = str(b.senderKey);
    const secretHash = str(b.secretHash);
    const from = (str(b.from, 24) ?? '').trim() || 'A player';
    const amount = b.amount;
    if (!senderKey || !secretHash || !/^[0-9a-f]{64}$/.test(secretHash)) return json(422, { error: 'Invalid transfer.' });
    if (!Number.isInteger(amount) || (amount as number) < 1 || (amount as number) > MAX_TRANSFER) return json(422, { error: 'Invalid amount.' });
    const t: Transfer = {
      amount: amount as number,
      from,
      status: 'pending',
      createdAt: now,
      expiresAt: now + TRANSFER_TTL,
      secretHash,
      senderHash: await sha256(senderKey),
    };
    if (!(await store.write(key, t, null))) return json(409, { error: 'That transfer already exists.' });
    return json(201, view(t, now));
  }

  const { value: t, etag } = await store.read(key);
  if (!t || !etag) return json(404, { error: 'Unknown transfer.' });

  if (b.action === 'status') return json(200, view(t, now));

  if (b.action === 'accept' || b.action === 'decline') {
    const secret = str(b.secret, 128);
    if (!secret || (await sha256(secret)) !== t.secretHash) return json(403, { error: 'This link is not valid.' });
    const v = view(t, now);
    if (v.status !== 'pending') {
      return json(409, { error: v.status === 'accepted' ? 'Already accepted.' : 'This transfer was cancelled or has expired.', ...v });
    }
    const status: TransferStatus = b.action === 'accept' ? 'accepted' : 'reverted';
    if (!(await store.write(key, { ...t, status }, etag))) return json(409, { error: 'Try again.' });
    return json(200, { ...v, status });
  }

  if (b.action === 'revert') {
    const senderKey = str(b.senderKey);
    if (!senderKey || (await sha256(senderKey)) !== t.senderHash) return json(403, { error: 'Not your transfer.' });
    if (t.status !== 'pending') return json(200, view(t, now)); // accepted stays accepted
    if (!(await store.write(key, { ...t, status: 'reverted' }, etag))) return json(409, { error: 'Try again.' });
    return json(200, { ...view(t, now), status: 'reverted' });
  }

  return json(400, { error: 'Unknown action.' });
}

/** In-memory store for local development and tests. */
export function memoryTransferStore(): TransferStore {
  const data = new Map<string, { value: Transfer; version: number }>();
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
