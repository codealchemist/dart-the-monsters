import QRCode from 'qrcode';
import './style.css';
import { sfx } from './game/audio.ts';
import { Game, type Partner } from './game/Game.ts';
import { linkedEdge, type LinkConfig, type NetMsg } from './net/link.ts';
import { hostRoom, joinRoom, parseRoom, type Connection, type HostSession } from './net/peer.ts';
import { getBest } from './storage.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const screens = ['menu', 'host', 'join', 'over'] as const;
type Screen = (typeof screens)[number];

const overlay = $('overlay');
const abilities = $('abilities');
const btnHeal = $('btn-heal');
const btnMulti = $('btn-multi');

let conn: Connection | null = null;
let linkCfg: LinkConfig | null = null;
let hostSession: HostSession | null = null;
let wakeLock: { release(): Promise<void> } | null = null;

const game = new Game($<HTMLCanvasElement>('game'), {
  onOver(score, newHigh) {
    $('over-score').textContent = String(Math.floor(score));
    $('over-best').textContent = String(getBest());
    $('over-high').classList.toggle('hidden', !newHigh);
    updateOverButtons();
    show('over');
  },
  onAllOver() {
    updateOverButtons();
  },
  onFrame(g) {
    btnHeal.style.setProperty('--p', String(g.healCharge));
    btnMulti.style.setProperty('--p', String(g.multiCharge));
    btnHeal.classList.toggle('ready', g.healCharge >= 1);
    btnMulti.classList.toggle('ready', g.multiCharge >= 1);
    btnMulti.classList.toggle('armed', g.multiArmed);
    abilities.classList.toggle('hidden', !g.active);
  },
});

function show(screen: Screen | null) {
  for (const s of screens) $(`screen-${s}`).classList.toggle('hidden', s !== screen);
  overlay.classList.toggle('hidden', screen === null);
  if (screen === 'menu') $('menu-best').textContent = String(getBest());
}

function toast(msg: string, ms = 3000) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout((toast as unknown as { timer: number }).timer);
  (toast as unknown as { timer: number }).timer = window.setTimeout(() => t.classList.add('hidden'), ms);
}

function layoutHint(cfg: LinkConfig, role: 'host' | 'guest'): string {
  if (cfg.layout === 'stack') {
    return 'Lay both phones flat, top edge touching top edge, each player at their own end. Darts that leave your top edge fly into the other phone.';
  }
  const side = linkedEdge(cfg, role);
  return role === 'host'
    ? `Stand the phones side by side, Player 2's phone on your ${side}. Your screens form one wide field.`
    : `Stand the phones side by side, yours on the host's ${side === 'left' ? 'right' : 'left'}. Your screens form one wide field.`;
}

// ------------------------------------------------------------------ game start

async function startGame(c: Connection | null, cfg: LinkConfig | null) {
  sfx.unlock();
  let partner: Partner | null = null;
  if (c && cfg) {
    partner = { role: c.role, cfg, edge: linkedEdge(cfg, c.role), send: (m) => c.send(m) };
    c.onMessage = onNetMessage;
  }
  show(null);
  game.start(partner);
  try {
    wakeLock = (await (navigator as Navigator & { wakeLock?: { request(t: string): Promise<{ release(): Promise<void> }> } }).wakeLock?.request('screen')) ?? null;
  } catch {
    /* not supported */
  }
}

function onNetMessage(msg: NetMsg) {
  if (msg.t === 'start' || msg.t === 'restart') {
    if (conn?.role === 'guest') {
      if (msg.t === 'start') linkCfg = msg.cfg;
      void startGame(conn, linkCfg);
    }
    return;
  }
  game.handleNet(msg);
}

function attachConnection(c: Connection) {
  conn = c;
  c.onMessage = onNetMessage;
  c.onClose = () => {
    if (conn !== c) return;
    conn = null;
    toast('Partner disconnected — playing solo');
    game.dropPartner();
    updateOverButtons();
    $('host-status').textContent = 'Player 2 disconnected.';
    $('join-status').textContent = 'Disconnected from host.';
    $('btn-host-start').classList.add('hidden');
  };
}

function leaveMultiplayer() {
  hostSession?.cancel();
  hostSession = null;
  conn?.close();
  conn = null;
  linkCfg = null;
}

function updateOverButtons() {
  const again = $<HTMLButtonElement>('btn-again');
  const note = $('over-partner');
  if (!conn) {
    again.disabled = false;
    again.textContent = 'Play again';
    note.textContent = '';
    return;
  }
  const allOver = game.state === 'over' && game.partnerStats.over;
  if (conn.role === 'host') {
    again.disabled = !allOver;
    again.textContent = allOver ? 'Play again (both)' : 'Partner still playing…';
  } else {
    again.disabled = true;
    again.textContent = allOver ? 'Waiting for host…' : 'Partner still playing…';
  }
  note.textContent = `Partner score: ${game.partnerStats.score}`;
}

// ------------------------------------------------------------------ menu

$('btn-solo').onclick = () => {
  leaveMultiplayer();
  void startGame(null, null);
};

$('btn-host').onclick = () => {
  leaveMultiplayer();
  $('host-setup').classList.remove('hidden');
  $('host-room').classList.add('hidden');
  show('host');
};

$('btn-join-open').onclick = () => {
  leaveMultiplayer();
  $('join-form').classList.remove('hidden');
  $('join-status').textContent = '';
  $('join-instructions').textContent = '';
  show('join');
};

for (const b of document.querySelectorAll<HTMLButtonElement>('.back')) {
  b.onclick = () => {
    leaveMultiplayer();
    show('menu');
  };
}

// ------------------------------------------------------------------ hosting

$('btn-create').onclick = async () => {
  const value = document.querySelector<HTMLInputElement>('input[name="layout"]:checked')!.value;
  const cfg: LinkConfig =
    value === 'stack' ? { layout: 'stack', guestSide: 'right' } : { layout: 'side', guestSide: value === 'side-left' ? 'left' : 'right' };
  linkCfg = cfg;
  $('host-setup').classList.add('hidden');
  $('host-room').classList.remove('hidden');
  $('btn-host-start').classList.add('hidden');
  $<HTMLImageElement>('qr').removeAttribute('src');
  $<HTMLInputElement>('join-link').value = '';
  $('host-status').textContent = 'Creating room…';
  $('host-instructions').textContent = layoutHint(cfg, 'host');

  try {
    const session = await hostRoom(cfg);
    hostSession = session;
    $<HTMLInputElement>('join-link').value = session.url;
    $<HTMLImageElement>('qr').src = await QRCode.toDataURL(session.url, { margin: 1, width: 280 });
    $('btn-share').classList.toggle('hidden', !navigator.share);
    $('host-status').textContent = 'Waiting for player 2 to scan the code…';
    const c = await session.connected;
    if (hostSession !== session) return c.close();
    hostSession = null;
    attachConnection(c);
    c.send({ t: 'hello', role: 'host' });
    $('host-status').textContent = 'Player 2 connected!';
    $('btn-host-start').classList.remove('hidden');
  } catch (e) {
    if ((e as Error).name === 'AbortError') return;
    $('host-status').textContent = `Error: ${(e as Error).message}`;
  }
};

$('btn-copy').onclick = async () => {
  const v = $<HTMLInputElement>('join-link').value;
  try {
    await navigator.clipboard.writeText(v);
    toast('Link copied');
  } catch {
    $<HTMLInputElement>('join-link').select();
  }
};

$('btn-share').onclick = () => {
  void navigator.share?.({ title: 'Dart the Monsters', text: 'Join my game!', url: $<HTMLInputElement>('join-link').value });
};

$('btn-host-start').onclick = () => {
  if (!conn || !linkCfg) return;
  conn.send({ t: 'start', cfg: linkCfg });
  void startGame(conn, linkCfg);
};

// ------------------------------------------------------------------ joining

async function join(room: string) {
  leaveMultiplayer();
  show('join');
  $('join-form').classList.add('hidden');
  $('join-status').textContent = 'Connecting…';
  $('join-instructions').textContent = '';
  try {
    const { conn: c, cfg } = await joinRoom(room);
    linkCfg = cfg;
    attachConnection(c);
    c.send({ t: 'hello', role: 'guest' });
    $('join-status').textContent = 'Connected! Waiting for the host to start…';
    $('join-instructions').textContent = layoutHint(cfg, 'guest');
  } catch (e) {
    $('join-status').textContent = `Error: ${(e as Error).message}`;
    $('join-form').classList.remove('hidden');
  }
}

$('btn-join').onclick = () => {
  const room = parseRoom($<HTMLInputElement>('join-code').value);
  if (!room) {
    $('join-status').textContent = 'That is not a valid link or room code.';
    return;
  }
  void join(room);
};

// ------------------------------------------------------------------ game over

$('btn-again').onclick = () => {
  if (conn?.role === 'host') {
    conn.send({ t: 'restart' });
    void startGame(conn, linkCfg);
  } else if (!conn) {
    void startGame(null, null);
  }
};

$('btn-menu').onclick = () => {
  leaveMultiplayer();
  game.stop();
  void wakeLock?.release().catch(() => {});
  wakeLock = null;
  show('menu');
};

btnHeal.addEventListener('pointerdown', (e) => {
  e.stopPropagation();
  game.useHeal();
});
btnMulti.addEventListener('pointerdown', (e) => {
  e.stopPropagation();
  game.toggleMulti();
});

// ------------------------------------------------------------------ boot

const params = new URLSearchParams(location.search);
const deepLink = params.get('join');
if (deepLink) {
  history.replaceState(null, '', location.pathname);
  const room = parseRoom(deepLink);
  if (room) void join(room);
  else show('menu');
} else {
  show('menu');
}

if (import.meta.env.DEV) (window as unknown as { game: Game }).game = game;
