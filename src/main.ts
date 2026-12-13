import QRCode from 'qrcode';
import './style.css';
import { sfx } from './game/audio.ts';
import { Game, type Partner } from './game/Game.ts';
import { linkedEdge, type LinkConfig, type NetMsg } from './net/link.ts';
import { hostRoom, joinRoom, parseRoom, type Connection, type HostSession } from './net/peer.ts';
import { bestWaveCleared, isSkinUnlocked, unlockWave } from './game/progress.ts';
import { accuracy, getStats } from './game/stats.ts';
import { buy, formatCoins, formatNumber, getCoins, getTiers, nextPrice, upgradeById, UPGRADES } from './game/upgrades.ts';
import { getSkinId, setSkinId, SKINS } from './game/skins/index.ts';
import { setupPwa } from './pwa.ts';
import { DEATH_DELAY } from './game/constants.ts';
import { PAID_GAMES, paidGamesLeft } from './game/daily.ts';
import { flushPendingScore, fetchHall, submitScore } from './net/scores.ts';
import { getBest, getPlayerName, setPlayerName } from './storage.ts';
import { randomPlayerName } from '../shared/names.ts';
import { nameKey, validatePlayerName } from '../shared/player-name.ts';
import type { HallEntry } from '../shared/hall-of-fame.ts';
// Vite bundles only this field from package.json, not the whole file.
import { version } from '../package.json';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const screens = ['menu', 'name', 'hall', 'shop', 'stats', 'host', 'join', 'over'] as const;
type Screen = (typeof screens)[number];

const overlay = $('overlay');
const abilities = $('abilities');
const btnHeal = $('btn-heal');
const btnMulti = $('btn-multi');
const btnSlow = $('btn-slow');
const btnPause = $('btn-pause');
const btnContinue = $('btn-continue');
/** the buttons the wave-8 enhancement improves */
const enhanceable = [btnHeal, btnMulti];
const slowDef = upgradeById('slow');
btnSlow.style.setProperty('--c', slowDef.color);
btnSlow.querySelector('.ring')!.after(svgIcon(slowDef.icon, 'icon'));

let conn: Connection | null = null;
let linkCfg: LinkConfig | null = null;
let hostSession: HostSession | null = null;
let wakeLock: { release(): Promise<void> } | null = null;

const game = new Game($<HTMLCanvasElement>('game'), {
  onOver(score, newHigh) {
    $('over-score').textContent = String(Math.floor(score));
    $('over-best').textContent = String(getBest());
    $('over-high').classList.toggle('hidden', !newHigh);
    renderOverCoins();
    updateOverButtons();
    void reportSoloScore(score, game.wave);
    // the death screen plays first (drawn on the canvas), then the menu slides in
    overTimer = window.setTimeout(() => {
      overTimer = 0;
      if (game.state === 'over') show('over', true);
    }, DEATH_DELAY * 1000);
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
    // enhanced (wave 8): thicker rings for good, and a 2s glow when it happens
    const glow = g.time - g.enhancedAt < 2;
    for (const b of enhanceable) {
      b.classList.toggle('enhanced', g.enhanced);
      b.classList.toggle('glow', glow);
    }
    // slow time: shows the charge, then the time left while it runs
    const slow = g.abilities.slow;
    btnSlow.classList.toggle('hidden', !slow);
    if (slow) {
      const active = g.slowLeft > 0;
      btnSlow.style.setProperty('--p', String(active ? g.slowLeft / slow.duration : g.slowCharge));
      btnSlow.classList.toggle('ready', g.slowReady);
      btnSlow.classList.toggle('armed', active);
    }
    abilities.classList.toggle('hidden', !g.active);
    btnPause.classList.toggle('hidden', !g.canPause);
    btnPause.classList.toggle('paused', g.paused);
    const pauseLabel = g.paused ? 'Resume' : 'Pause';
    if (btnPause.getAttribute('aria-label') !== pauseLabel) btnPause.setAttribute('aria-label', pauseLabel);
    // Continue: under the results panel once every line is up
    const showContinue = g.resultsDone && !g.paused;
    btnContinue.classList.toggle('hidden', !showContinue);
    if (showContinue) btnContinue.style.top = `${Math.round((g.report!.panelBottom ?? 600) * g.scale + 14)}px`;
  },
});

/** the game-over menu waiting for the death screen to finish */
let overTimer = 0;

/** Shows one screen (null: none). `animate` fades the overlay in and slides the screen up. */
function show(screen: Screen | null, animate = false) {
  clearTimeout(overTimer); // whatever shows now wins over a pending game-over menu
  overTimer = 0;
  for (const s of screens) $(`screen-${s}`).classList.toggle('hidden', s !== screen);
  overlay.classList.toggle('hidden', screen === null);
  overlay.classList.remove('enter');
  if (animate && screen) {
    void overlay.offsetWidth; // restart the animation
    overlay.classList.add('enter');
  }
  if (screen === 'menu') {
    $('menu-best').textContent = String(getBest());
    $('menu-coins').textContent = formatCoins(getCoins());
    renderDaily($('menu-daily'));
    renderSkinPicker();
  }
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
  reportId++; // a save still in flight belongs to the last game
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

function renderSkinPicker() {
  const picker = $('skin-picker');
  const current = getSkinId();
  // a skin unlocked during the last game becomes available right away
  if (game.skin.def.id !== current) game.setSkin(current);
  picker.replaceChildren(
    ...SKINS.map((skin) => {
      const locked = !isSkinUnlocked(skin.id);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'skin';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(skin.id === current));
      const img = document.createElement('img');
      img.src = skin.body.src;
      img.alt = '';
      const label = document.createElement('span');
      label.textContent = skin.name;
      b.append(img, label);
      if (locked) {
        b.classList.add('locked');
        b.setAttribute('aria-disabled', 'true');
        const note = document.createElement('small');
        note.className = 'unlock';
        note.textContent = `Unlocked after wave ${unlockWave(skin.id)}`;
        const lock = document.createElement('span');
        lock.className = 'lock';
        lock.setAttribute('aria-hidden', 'true');
        lock.textContent = '🔒';
        b.append(note, lock);
        b.setAttribute('aria-label', `${skin.name}, locked. ${note.textContent}.`);
        return b;
      }
      b.onclick = () => {
        setSkinId(skin.id);
        game.setSkin(skin.id);
        renderSkinPicker();
      };
      return b;
    }),
  );
}
renderSkinPicker();

$('btn-solo').onclick = () => {
  leaveMultiplayer();
  const input = $<HTMLInputElement>('player-name');
  input.value = getPlayerName() ?? randomPlayerName();
  setNameError('');
  show('name');
};

// ------------------------------------------------------------------ player name (solo)

function setNameError(msg: string) {
  $('name-error').textContent = msg;
  $('player-name').setAttribute('aria-invalid', String(!!msg));
}

$('player-name').addEventListener('input', () => {
  const v = $<HTMLInputElement>('player-name').value;
  // validate as they type, but don't nag about length until they've typed something
  const r = validatePlayerName(v);
  setNameError(!r.ok && v.trim().length >= 2 ? r.error : '');
});

$('btn-reroll').onclick = () => {
  $<HTMLInputElement>('player-name').value = randomPlayerName();
  setNameError('');
};

$('name-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>('player-name');
  const r = validatePlayerName(input.value);
  if (!r.ok) {
    setNameError(r.error);
    input.focus();
    return;
  }
  input.value = r.name;
  setPlayerName(r.name);
  void startGame(null, null);
});

// ------------------------------------------------------------------ hall of fame

/** Bumped for every game over, so a slow save can't overwrite a newer game's status. */
let reportId = 0;

async function reportSoloScore(score: number, wave: number) {
  const id = ++reportId;
  const status = $('over-hall');
  const hallBtn = $('btn-over-hall');
  status.textContent = '';
  hallBtn.classList.add('hidden');
  const name = getPlayerName();
  if (conn || !name || score < 1) return;
  status.textContent = 'Saving to the hall of fame…';
  let text: string;
  try {
    const { rank, best } = await submitScore(name, score, wave);
    text = rank
      ? `${name} is #${rank} in the hall of fame!`
      : best
        ? `Your best is still #${best.rank} with ${best.score.toLocaleString()}, ${name}.`
        : `Not in the top 100 this time, ${name}.`;
  } catch (e) {
    text = (e as { permanent?: boolean }).permanent
      ? (e as Error).message
      : "Couldn't reach the hall of fame. Your score will be sent next time you're online.";
  }
  if (id !== reportId) return;
  status.textContent = text;
  hallBtn.classList.remove('hidden');
}

function renderHall(entries: HallEntry[]) {
  const me = getPlayerName();
  const list = $('hall-list');
  list.replaceChildren(
    ...entries.map((e, i) => {
      const li = document.createElement('li');
      if (me && nameKey(me) === nameKey(e.name)) li.className = 'me';
      const rank = document.createElement('span');
      rank.className = 'rank';
      rank.textContent = `${i + 1}`;
      const who = document.createElement('span');
      who.className = 'who';
      who.textContent = e.name; // textContent: names are user input
      const pts = document.createElement('span');
      pts.className = 'pts';
      pts.textContent = e.score.toLocaleString();
      const wave = document.createElement('small');
      wave.textContent = `wave ${e.wave}`;
      pts.append(wave);
      li.append(rank, who, pts);
      return li;
    }),
  );
  $('hall-status').textContent = entries.length ? '' : 'No scores yet. Be the first!';
}

async function openHall() {
  show('hall');
  $('hall-list').replaceChildren();
  $('hall-status').textContent = 'Loading…';
  try {
    renderHall(await fetchHall());
    $('hall-list').querySelector('.me')?.scrollIntoView({ block: 'center' });
  } catch {
    $('hall-status').textContent = "Couldn't load the hall of fame. Check your connection.";
  }
}

$('btn-hall').onclick = () => void openHall();

// ------------------------------------------------------------------ shop

/** A gold pill with a coin and an amount: how coins look everywhere. */
function coinPill(amount: string, big = false) {
  const pill = document.createElement('span');
  pill.className = big ? 'coins big' : 'coins';
  const b = document.createElement('b');
  b.textContent = amount;
  const label = document.createElement('span');
  label.className = 'sr-only';
  label.textContent = ' dart coins';
  pill.append(coinIcon(), b, label);
  return pill;
}

const games = (n: number) => `${n} ${n === 1 ? 'game' : 'games'}`;

/** Shows in `el` how many of today's paid games are left, once one is used (it resets at midnight). */
function renderDaily(el: HTMLElement) {
  const left = paidGamesLeft();
  el.classList.toggle('hidden', left >= PAID_GAMES);
  el.classList.toggle('spent', left <= 0);
  el.textContent = left <= 0 ? 'No more paid games today: come back tomorrow for dart coins!' : `Dart coins today: ${games(left)} left that pay.`;
}

/** Game over: what this game earned and what's in the bank. */
function renderOverCoins() {
  renderDaily($('over-daily'));
  if (game.paid === false) $('over-daily').classList.add('hidden'); // the line below says it already
  const earned = game.coinsEarned;
  const none = game.paid === false ? `No dart coins this game: only ${games(PAID_GAMES)} a day pay. Come back tomorrow!` : 'Clear a wave to earn dart coins.';
  $('over-coins').replaceChildren(...(earned ? ['Earned ', coinPill(`+${formatCoins(earned)}`), ' · bank ', coinPill(formatCoins(getCoins()))] : [none]));
}

function coinIcon() {
  const c = document.createElement('span');
  c.className = 'coin';
  c.setAttribute('aria-hidden', 'true');
  return c;
}

/** A stroked 24×24 icon from upgrades.ts; it takes its color from the nearest `--c`. */
function svgIcon(path: string, ...classes: string[]) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add(...classes);
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', path);
  svg.append(p);
  return svg;
}

function renderShop(message = '') {
  const tiers = getTiers();
  const coins = getCoins();
  $('shop-coins').textContent = formatNumber(coins); // exact: you're about to spend it
  $('shop-status').textContent = message;
  $('shop-list').replaceChildren(
    ...UPGRADES.map((u) => {
      const tier = tiers[u.id];
      const max = u.prices.length;
      const price = nextPrice(u.id, tiers);
      const li = document.createElement('li');
      li.style.setProperty('--c', u.color);
      li.classList.toggle('owned', tier > 0);

      const name = document.createElement('div');
      name.className = 'shop-name';
      const title = document.createElement('b');
      title.textContent = u.name;
      const pips = document.createElement('span');
      pips.className = 'pips';
      pips.setAttribute('aria-label', `Tier ${tier} of ${max}`);
      for (let i = 1; i <= max; i++) {
        const pip = document.createElement('i');
        if (i <= tier) pip.className = 'on';
        pips.append(pip);
      }
      name.append(title, pips);

      const desc = document.createElement('p');
      desc.className = 'shop-desc';
      // the pips show what's owned; the text says what the next tier gives
      desc.textContent = price === null ? u.describe(tier) : `${tier ? `Tier ${tier + 1}: ` : ''}${u.describe(tier + 1)}`;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'buy';
      if (price === null) {
        btn.textContent = 'Maxed';
        btn.disabled = true;
      } else {
        btn.append(tier ? 'Upgrade ' : 'Buy ', coinIcon(), formatCoins(price));
        btn.disabled = coins < price;
        btn.setAttribute('aria-label', `${tier ? 'Upgrade' : 'Buy'} ${u.name} for ${formatCoins(price)} dart coins`);
        btn.onclick = () => {
          const r = buy(u.id);
          renderShop(r.ok ? `${u.name} is now tier ${r.tier}.` : r.error);
        };
      }

      const body = document.createElement('div');
      body.className = 'shop-body';
      body.append(name, desc);
      li.append(svgIcon(u.icon, 'icon', 'shop-icon'), body, btn);
      return li;
    }),
  );
}

/** where the shop's Back button goes: the menu, or the game-over screen it was opened from */
let shopReturn: 'menu' | 'over' = 'menu';
function openShop(from: 'menu' | 'over') {
  shopReturn = from;
  renderShop();
  renderDaily($('shop-daily'));
  show('shop');
}
$('btn-shop').onclick = () => openShop('menu');

// ------------------------------------------------------------------ stats

/** Big numbers stay readable: 12,345 in full, 1.2M past 100,000. */
const pretty = (n: number) => (n < 100_000 ? formatNumber(n) : formatCoins(n));

function renderStats() {
  const s = getStats();
  const tile = (label: string, value: string, extra: { note?: string; cls?: string } = {}) => {
    const div = document.createElement('div');
    if (extra.cls) div.className = extra.cls;
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = value;
    if (extra.note) {
      const small = document.createElement('small');
      small.textContent = extra.note;
      dd.append(small);
    }
    div.append(dt, dd);
    return div;
  };
  const pct = Math.round(accuracy(s) * 100);
  $('stats-list').replaceChildren(
    tile('Highest wave', formatNumber(Math.max(s.bestWave, bestWaveCleared())), { cls: 'gold' }),
    tile('Best score', pretty(getBest()), { cls: 'gold' }),
    tile('Most kills in a game', pretty(s.mostKills)),
    tile('Monsters killed', pretty(s.kills)),
    tile('Darts thrown', pretty(s.thrown)),
    tile('Accuracy', s.thrown ? `${pct}%` : '–', { note: s.thrown ? `${pretty(s.hits)} hits` : undefined }),
    tile('Best hit streak', pretty(s.bestStreak), { note: 'darts in a row' }),
    tile('Games played', pretty(s.games)),
    tile('Dart coins earned', formatCoins(s.coins), { cls: 'wide gold' }),
  );
  const left = paidGamesLeft();
  $('stats-today').textContent = `Today: ${PAID_GAMES - left} of ${PAID_GAMES} paid games played. ${
    left ? `${games(left)} left that pay dart coins.` : 'Come back tomorrow for more dart coins!'
  }`;
}
$('btn-stats').onclick = () => {
  renderStats();
  show('stats');
};
$('btn-over-shop').onclick = () => openShop('over');
$('btn-over-hall').onclick = () => {
  game.stop();
  void openHall();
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

// every Back leaves a 2-player session and goes to the menu, except the shop's (below)
for (const b of document.querySelectorAll<HTMLButtonElement>('.back:not(#btn-shop-back)')) {
  b.onclick = () => {
    leaveMultiplayer();
    show('menu');
  };
}
// the shop's Back returns where it was opened from, keeping a 2-player connection after game over
$('btn-shop-back').onclick = () => {
  if (shopReturn === 'over') {
    renderOverCoins();
    show('over');
  } else show('menu');
};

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
btnPause.addEventListener('pointerdown', (e) => {
  e.stopPropagation();
  e.preventDefault(); // no focus from a tap or click, so a later Enter or Space doesn't press it
  game.togglePause();
});
btnPause.addEventListener('click', (e) => {
  // keyboard (Enter/Space on the focused button); a tap already toggled on pointerdown
  if (e.detail === 0) game.togglePause();
});
btnContinue.addEventListener('pointerdown', (e) => e.stopPropagation()); // not a tap on the field
btnContinue.addEventListener('click', () => game.continueAfterResults());
btnSlow.addEventListener('pointerdown', (e) => {
  e.stopPropagation();
  game.useSlow();
});

// ------------------------------------------------------------------ boot

$('app-version').textContent = `v${version}`;
setupPwa($<HTMLButtonElement>('btn-install'), $('ios-install'));
void flushPendingScore();
window.addEventListener('online', () => void flushPendingScore());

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

if (import.meta.env.DEV) {
  (window as unknown as { game: Game }).game = game;
  // Dev-only shortcut to the Skin Lab; Vite drops this block from production builds.
  const lab = document.createElement('a');
  lab.href = '/skin-lab.html';
  lab.className = 'devlink';
  lab.textContent = '🛠 Skin Lab';
  lab.title = 'Dev only: calibrate player skins';
  $('screen-menu').append(lab);
}
