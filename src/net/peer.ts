import type { LinkConfig, NetMsg, Role } from './link.ts';
import { deleteRoom, getSignal, pollSignal, putSignal } from './signaling.ts';

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }],
};

export interface Connection {
  role: Role;
  send(msg: NetMsg): void;
  onMessage: (msg: NetMsg) => void;
  onClose: () => void;
  close(): void;
}

interface OfferBlob {
  sdp: RTCSessionDescriptionInit;
  cfg: LinkConfig;
}
interface AnswerBlob {
  sdp: RTCSessionDescriptionInit;
}

/** A GUID room id; falls back to getRandomValues where randomUUID needs a secure context. */
export function newRoomId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function joinUrl(room: string): string {
  return `${location.origin}${location.pathname}?join=${room}`;
}

/** Accepts a full join link or a bare room id. */
export function parseRoom(input: string): string | null {
  const s = input.trim();
  const m = s.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  return m ? m[0].toLowerCase() : null;
}

/** Non-trickle ICE: wait until all candidates are in the local SDP (or give up after a few seconds). */
function iceGathered(pc: RTCPeerConnection, timeout = 4000): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      pc.removeEventListener('icegatheringstatechange', check);
      clearTimeout(timer);
      resolve();
    };
    const check = () => pc.iceGatheringState === 'complete' && done();
    const timer = setTimeout(done, timeout);
    pc.addEventListener('icegatheringstatechange', check);
  });
}

function channelOpen(dc: RTCDataChannel, timeout = 30000): Promise<void> {
  if (dc.readyState === 'open') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Could not connect to the other phone.')), timeout);
    dc.addEventListener('open', () => (clearTimeout(timer), resolve()), { once: true });
    dc.addEventListener('close', () => (clearTimeout(timer), reject(new Error('Connection closed.'))), { once: true });
  });
}

function wrap(pc: RTCPeerConnection, dc: RTCDataChannel, role: Role): Connection {
  let closed = false;
  const conn: Connection = {
    role,
    send(msg) {
      if (dc.readyState === 'open') dc.send(JSON.stringify(msg));
    },
    onMessage: () => {},
    onClose: () => {},
    close() {
      if (closed) return;
      closed = true;
      dc.close();
      pc.close();
    },
  };
  const lost = () => {
    if (closed) return;
    closed = true;
    pc.close();
    conn.onClose();
  };
  dc.addEventListener('message', (e) => {
    try {
      conn.onMessage(JSON.parse(e.data as string) as NetMsg);
    } catch {
      /* ignore malformed */
    }
  });
  dc.addEventListener('close', lost);
  pc.addEventListener('connectionstatechange', () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') lost();
  });
  return conn;
}

export interface HostSession {
  room: string;
  url: string;
  connected: Promise<Connection>;
  cancel(): void;
}

export async function hostRoom(cfg: LinkConfig): Promise<HostSession> {
  const room = newRoomId();
  const pc = new RTCPeerConnection(RTC_CONFIG);
  const dc = pc.createDataChannel('game', { ordered: true });
  await pc.setLocalDescription(await pc.createOffer());
  await iceGathered(pc);
  await putSignal(room, 'offer', { sdp: pc.localDescription!.toJSON(), cfg } satisfies OfferBlob);

  const ac = new AbortController();
  const connected = (async () => {
    const answer = await pollSignal<AnswerBlob>(room, 'answer', ac.signal);
    await pc.setRemoteDescription(answer.sdp);
    await channelOpen(dc);
    void deleteRoom(room); // signaling is done: clean up the blobs
    return wrap(pc, dc, 'host');
  })();
  connected.catch(() => pc.close());

  return {
    room,
    url: joinUrl(room),
    connected,
    cancel() {
      ac.abort();
      pc.close();
      void deleteRoom(room);
    },
  };
}

export async function joinRoom(room: string): Promise<{ conn: Connection; cfg: LinkConfig }> {
  const offer = await getSignal<OfferBlob>(room, 'offer');
  if (!offer) throw new Error('Room not found or expired. Ask the host for a new code.');
  const pc = new RTCPeerConnection(RTC_CONFIG);
  const channel = new Promise<RTCDataChannel>((resolve) => {
    pc.addEventListener('datachannel', (e) => resolve(e.channel), { once: true });
  });
  try {
    await pc.setRemoteDescription(offer.sdp);
    await pc.setLocalDescription(await pc.createAnswer());
    await iceGathered(pc);
    await putSignal(room, 'answer', { sdp: pc.localDescription!.toJSON() } satisfies AnswerBlob);
    const dc = await Promise.race([
      channel,
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('Could not connect to the host.')), 30000)),
    ]);
    await channelOpen(dc);
    return { conn: wrap(pc, dc, 'guest'), cfg: offer.cfg };
  } catch (e) {
    pc.close();
    throw e;
  }
}
