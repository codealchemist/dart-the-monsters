import { TRANSFER_TTL } from '../../shared/transfers.ts';
import { getOutgoing, playerId, randomToken, senderKey, setOutgoing, type Outgoing } from '../game/outbox.ts';
import { addCoins, removeCoins, spendableCoins } from '../game/upgrades.ts';

/**
 * Sending dart coins to another player. The sender's coins are locked while a
 * transfer is pending; the receiver opens a link (`?gift=<sender>.<id>#<secret>`)
 * and accepts or declines. Unaccepted transfers revert after 48 hours.
 */

const API = '/api/transfers';

export interface TransferView {
  amount: number;
  from: string;
  to?: string;
  status: 'pending' | 'accepted' | 'reverted';
  expiresAt: number;
}

export class TransferError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function call(body: Record<string, unknown>): Promise<TransferView> {
  let res: Response;
  try {
    res = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new TransferError('No connection. Try again when you are online.', 0);
  }
  const data = (await res.json().catch(() => ({}))) as Partial<TransferView> & { error?: string };
  if (!res.ok) throw new TransferError(data.error ?? `Something went wrong (${res.status}).`, res.status);
  return data as TransferView;
}

/** The player id a sent transfer is kept under: its own, so a changed id can't orphan it. */
const senderOf = (t: Pick<Outgoing, 'sender'>) => t.sender ?? playerId();

export function giftLink(t: Pick<Outgoing, 'id' | 'secret' | 'sender'>, origin = location.origin): string {
  return `${origin}/?gift=${senderOf(t)}.${t.id}#${t.secret}`;
}

/** Reads a gift link's parts: the query's `gift` and the fragment's secret. */
export function parseGift(search: string, hash: string): { sender: string; id: string; secret: string } | null {
  const m = /^([A-Za-z0-9_-]{16,64})\.([A-Za-z0-9_-]{16,64})$/.exec(new URLSearchParams(search).get('gift') ?? '');
  const secret = hash.replace(/^#/, '');
  if (!m || !/^[A-Za-z0-9_-]{16,128}$/.test(secret)) return null;
  return { sender: m[1], id: m[2], secret };
}

async function sha256(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Sends `amount` coins (to a player named `to`, optional): registers the transfer, then locks the coins. Returns the link to share. */
export async function sendCoins(amount: number, from: string, to = '', now = Date.now()): Promise<string> {
  if (!Number.isInteger(amount) || amount < 1) throw new TransferError('Enter how many coins to send.', 422);
  if (amount > spendableCoins()) throw new TransferError("You can't send more coins than you have (locked coins don't count).", 422);
  const t: Outgoing = { id: randomToken(), sender: playerId(), senderKey: senderKey(), amount, secret: randomToken(24), createdAt: now, expiresAt: now + TRANSFER_TTL };
  const view = await call({ action: 'create', sender: t.sender, senderKey: t.senderKey, id: t.id, secretHash: await sha256(t.secret), amount, from, to });
  setOutgoing([...getOutgoing(), { ...t, ...(view.to ? { to: view.to } : {}), expiresAt: view.expiresAt }]);
  return giftLink(t);
}

/**
 * Asks the server about every pending transfer: accepted ones take their coins
 * for good, reverted or expired ones unlock them. Anything it can't reach stays
 * locked. Returns what changed.
 */
export async function settleTransfers(): Promise<{ sent: number; returned: number }> {
  const out = { sent: 0, returned: 0 };
  for (const t of getOutgoing()) {
    let status: TransferView['status'];
    try {
      status = (await call({ action: 'status', sender: senderOf(t), id: t.id })).status;
    } catch (e) {
      if (!(e instanceof TransferError) || e.status !== 404) continue;
      status = 'reverted'; // never stored: nothing to wait for
    }
    if (status === 'pending') continue;
    if (status === 'accepted') {
      removeCoins(t.amount);
      out.sent += t.amount;
    } else out.returned += t.amount;
    setOutgoing(getOutgoing().filter((x) => x.id !== t.id));
  }
  return out;
}

/** The sender takes a pending transfer back; its coins unlock once the server agrees. */
export async function cancelTransfer(id: string): Promise<TransferView> {
  const t = getOutgoing().find((x) => x.id === id);
  const view = await call({ action: 'revert', sender: t ? senderOf(t) : playerId(), id, senderKey: t?.senderKey ?? senderKey() });
  await settleTransfers();
  return view;
}

export const giftStatus = (sender: string, id: string) => call({ action: 'status', sender, id });

/** The receiver takes the coins. */
export async function acceptGift(g: { sender: string; id: string; secret: string }): Promise<TransferView> {
  const view = await call({ action: 'accept', ...g });
  addCoins(view.amount);
  return view;
}

export const declineGift = (g: { sender: string; id: string; secret: string }) => call({ action: 'decline', ...g });

/** Is this gift one this device sent? */
export const isOwnGift = (sender: string) => sender === playerId();
