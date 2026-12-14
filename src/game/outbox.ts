/**
 * Dart coins this device has sent and that aren't settled yet. They stay in
 * the coin total but are locked: the shop can't spend them and they can't be
 * sent again. Kept apart from upgrades.ts so it imports nothing.
 */

export interface Outgoing {
  id: string;
  /** the player id it was sent from (where the server keeps it) */
  sender?: string;
  /** the sender key it was created with (proves it's ours, to take it back) */
  senderKey?: string;
  amount: number;
  /** the receiver's name, when the sender gave one */
  to?: string;
  /** the link's secret, so the sender can copy the link again */
  secret: string;
  createdAt: number;
  expiresAt: number;
}

const OUT_KEY = 'dart-the-monsters:transfers-out';
const ID_KEY = 'dart-the-monsters:player-id';
const SENDER_KEY = 'dart-the-monsters:sender-key';

const optionalString = (v: unknown) => v === undefined || typeof v === 'string';

export function getOutgoing(): Outgoing[] {
  try {
    const list = JSON.parse(localStorage.getItem(OUT_KEY) ?? '[]') as unknown;
    if (!Array.isArray(list)) return [];
    return list.filter(
      (t): t is Outgoing =>
        !!t &&
        typeof t.id === 'string' &&
        optionalString(t.sender) &&
        optionalString(t.senderKey) &&
        optionalString(t.to) &&
        Number.isInteger(t.amount) &&
        t.amount > 0 &&
        typeof t.secret === 'string' &&
        typeof t.expiresAt === 'number',
    );
  } catch {
    return [];
  }
}

export function setOutgoing(list: Outgoing[]) {
  localStorage.setItem(OUT_KEY, JSON.stringify(list));
}

/** Coins locked in transfers that aren't settled yet. */
export function lockedCoins(): number {
  return getOutgoing().reduce((sum, t) => sum + t.amount, 0);
}

/** A random URL-safe token with `bytes` bytes of randomness. */
export function randomToken(bytes = 18): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const stored = (key: string) => {
  let v = localStorage.getItem(key);
  if (!v || !/^[A-Za-z0-9_-]{16,64}$/.test(v)) localStorage.setItem(key, (v = randomToken()));
  return v;
};

/** This device's player id: where its transfers are kept on the server. */
export const playerId = () => stored(ID_KEY);
/** Proves to the server that a transfer is this device's own (it only keeps the hash). */
export const senderKey = () => stored(SENDER_KEY);
