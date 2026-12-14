import QRCode from 'qrcode';
import './style.css';
import { sfx } from './game/audio.ts';
import { Game, type Partner } from './game/Game.ts';
import { linkedEdge, type LinkConfig, type NetMsg } from './net/link.ts';
import { hostRoom, joinRoom, parseRoom, type Connection, type HostSession } from './net/peer.ts';
import { bestWaveCleared, isSkinUnlocked, unlockWave } from './game/progress.ts';
import { accuracy, getStats } from './game/stats.ts';
import { buy, formatCoins, formatNumber, getCoins, getTiers, nextPrice, spendableCoins, upgradeById, UPGRADES } from './game/upgrades.ts';
import { getOutgoing, lockedCoins } from './game/outbox.ts';
import { acceptGift, cancelTransfer, declineGift, giftLink, giftStatus, isOwnGift, parseGift, sendCoins, settleTransfers } from './net/transfers.ts';
import { MAX_TRANSFER } from '../shared/transfers.ts';
import { getSkinId, setSkinId, SKINS } from './game/skins/index.ts';
import { setupPwa } from './pwa.ts';
import { DEATH_DELAY } from './game/constants.ts';
import { PAID_GAMES, paidGamesLeft } from './game/daily.ts';
import { flushPendingScore, fetchHall, submitScore } from './net/scores.ts';
import { getBest, getPlayerName, setPlayerName } from './storage.ts';
import { randomPlayerName } from '../shared/names.ts';
import { nameKey, normalizePlayerName, validatePlayerName } from '../shared/player-name.ts';
import type { HallEntry } from '../shared/hall-of-fame.ts';
// Vite bundles only this field from package.json, not the whole file.
import { version } from '../package.json';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const screens = ['menu', 'name', 'hall', 'shop', 'stats', 'send', 'gift', 'host', 'join', 'over'] as const;
type Screen = (typeof screens)[number];

const overlay = $('overlay');
const abilities = $('abilities');
const btnHeal = $('btn-heal');
const btnMulti = $('btn-multi');
const btnSlow = $('btn-slow');
const btnPause = $('btn-pause');
const btnContinue = $('btn-continue');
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
    btnMulti.classList.toggle('hidden', !g.abilities.multi); // shows up at wave 7 unless Bigger fan is bought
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
    $('menu-coins').textContent = formatCoins(spendableCoins());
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

/** A bar of `max` segments, the first `on` of them filled. */
function tierBar(on: number, max: number) {
  const bar = document.createElement('span');
  bar.className = 'tier-bar';
  for (let i = 1; i <= max; i++) {
    const seg = document.createElement('i');
    if (i <= on) seg.className = 'on';
    bar.append(seg);
  }
  return bar;
}

/** Text of a given class, as a block. */
function line(cls: string, ...parts: (string | Node)[]) {
  const p = document.createElement('p');
  p.className = cls;
  p.append(...parts);
  return p;
}

/** `just` is the upgrade just bought, which gets a short celebration. */
function renderShop(message = '', just: string | null = null) {
  const tiers = getTiers();
  const coins = spendableCoins();
  $('shop-coins').textContent = formatNumber(coins); // exact: you're about to spend it
  $('shop-status').textContent = message || lockedNote();
  $('shop-list').replaceChildren(
    ...UPGRADES.map((u) => {
      const tier = tiers[u.id];
      const max = u.prices.length;
      const price = nextPrice(u.id, tiers);
      const affordable = price !== null && coins >= price;
      const li = document.createElement('li');
      li.style.setProperty('--c', u.color);
      li.classList.toggle('owned', tier > 0);
      li.classList.toggle('maxed', price === null);
      li.classList.toggle('affordable', affordable);
      li.classList.toggle('just-bought', u.id === just);

      const tile = document.createElement('span');
      tile.className = 'shop-tile';
      tile.append(svgIcon(u.icon, 'icon', 'shop-icon'));

      const head = document.createElement('div');
      head.className = 'shop-name';
      const title = document.createElement('b');
      title.textContent = u.name;
      const chip = document.createElement('span');
      chip.className = 'tier-chip';
      chip.textContent = price === null ? 'Max' : `${tier}/${max}`;
      chip.setAttribute('aria-label', `Tier ${tier} of ${max}`);
      head.append(title, chip);

      const body = document.createElement('div');
      body.className = 'shop-body';
      body.append(head, tierBar(tier, max));
      // what's owned now, and what the next tier gives
      if (tier > 0) body.append(line('shop-now', u.describe(tier)));
      if (price !== null) body.append(line('shop-next', tier ? 'Next: ' : '', u.describe(tier + 1)));

      const foot = document.createElement('div');
      foot.className = 'shop-foot';
      if (price === null) {
        foot.append(line('shop-maxed', '✓ Fully upgraded'));
      } else {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'buy';
        btn.append(tier ? 'Upgrade ' : 'Buy ', coinIcon(), formatCoins(price));
        btn.disabled = !affordable;
        btn.setAttribute('aria-label', `${tier ? 'Upgrade' : 'Buy'} ${u.name} for ${formatCoins(price)} dart coins`);
        btn.onclick = () => {
          const r = buy(u.id);
          if (r.ok) sfx.coinsDone();
          renderShop(r.ok ? `${u.name} is now tier ${r.tier}.` : r.error, r.ok ? u.id : null);
        };
        // the button, and under it (as wide as it) how far the coins go toward the price
        const buyBox = document.createElement('div');
        buyBox.className = 'shop-buy';
        buyBox.append(btn);
        if (!affordable) {
          const meter = document.createElement('span');
          meter.className = 'need-meter';
          meter.style.setProperty('--p', String(Math.min(1, coins / price)));
          buyBox.append(meter, line('need-text', `${formatCoins(price - coins)} more to go`));
        }
        foot.append(buyBox);
      }

      li.append(tile, body, foot);
      return li;
    }),
  );
}

/** where the shop's Back button goes: the menu, or the game-over screen it was opened from */
let shopReturn: 'menu' | 'over' = 'menu';
function openShop(from: 'menu' | 'over') {
  shopReturn = from;
  renderShop();
  void checkTransfers().then(() => !$('screen-shop').classList.contains('hidden') && renderShop());
  renderDaily($('shop-daily'));
  show('shop');
}
$('btn-shop').onclick = () => openShop('menu');

// ------------------------------------------------------------------ stats

/** Big numbers stay readable: 12,345 in full, 1.2M past 100,000. */
const pretty = (n: number) => (n < 100_000 ? formatNumber(n) : formatCoins(n));

/** Stroked 24×24 icons for the stats screen. */
const STAT_ICONS = {
  trophy: 'M8 21h8M12 16v5M7 4h10v5a5 5 0 0 1-10 0zM7 6H4a3 3 0 0 0 3.5 4M17 6h3a3 3 0 0 1-3.5 4',
  wave: 'M3 9c2-2.5 4-2.5 6 0s4 2.5 6 0 4-2.5 6 0M3 15c2-2.5 4-2.5 6 0s4 2.5 6 0 4-2.5 6 0',
  monster: 'M5 20v-8a7 7 0 0 1 14 0v8l-2.5-2-2.5 2-2-2-2 2-2.5-2zM9.5 11h.01M14.5 11h.01',
  burst: 'M12 2v5M12 17v5M2 12h5M17 12h5M5 5l3.5 3.5M15.5 15.5 19 19M19 5l-3.5 3.5M8.5 15.5 5 19',
  games: 'M6 9h12a4 4 0 0 1 0 8c-1.5 0-2.5-1-3.5-2h-5c-1 1-2 2-3.5 2a4 4 0 0 1 0-8zM8 11v3M6.5 12.5h3M15 12h.01M17 13.5h.01',
  target: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM12 12h.01',
  avg: 'M4 20h16M7 16v-4M12 16V8M17 16v-6M4 12l5-4 4 3 7-6',
} as const;

/** A number that counts up from 0 when the screen opens. */
function countUp(el: HTMLElement, to: number, format: (n: number) => string) {
  el.textContent = format(to);
  if (!to || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const start = performance.now();
  const ms = 700;
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / ms);
    el.textContent = format(t < 1 ? Math.round(to * (1 - (1 - t) ** 3)) : to);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** A stat: icon, a value that counts up, its label and an optional note. */
function statTile(o: { icon: string | 'coin'; color: string; label: string; value: number; format?: (n: number) => string; note?: string; cls?: string }) {
  const div = document.createElement('div');
  div.className = `stat ${o.cls ?? ''}`.trim();
  div.style.setProperty('--c', o.color);
  const icon = o.icon === 'coin' ? Object.assign(coinIcon(), { className: 'coin stat-icon' }) : svgIcon(o.icon, 'icon', 'stat-icon');
  const dt = document.createElement('dt');
  dt.textContent = o.label;
  const dd = document.createElement('dd');
  const num = document.createElement('span');
  num.className = 'stat-num';
  dd.append(num);
  countUp(num, o.value, o.format ?? pretty);
  if (o.note) {
    const small = document.createElement('small');
    small.textContent = o.note;
    dd.append(small);
  }
  div.append(icon, dt, dd);
  return div;
}

function renderStats() {
  const s = getStats();
  const played = s.games > 0;
  $('stats-empty').classList.toggle('hidden', played);
  const perGame = (n: number) => (s.games ? Math.round(n / s.games) : 0);

  // the two records, big
  $('stats-records').replaceChildren(
    statTile({ icon: STAT_ICONS.trophy, color: '#fde68a', label: 'Best score', value: getBest(), cls: 'record' }),
    statTile({ icon: STAT_ICONS.wave, color: '#fde68a', label: 'Highest wave', value: Math.max(s.bestWave, bestWaveCleared()), format: formatNumber, cls: 'record' }),
  );

  // aim: a ring for accuracy, the hit numbers and best streak beside it
  const pct = s.thrown ? Math.round(accuracy(s) * 100) : 0;
  const ring = document.createElement('div');
  ring.className = 'aim-ring';
  ring.style.setProperty('--p', String(pct / 100));
  ring.setAttribute('role', 'img');
  ring.setAttribute('aria-label', s.thrown ? `Accuracy ${pct}%` : 'No darts thrown yet');
  const ringNum = document.createElement('b');
  countUp(ringNum, pct, (n) => (s.thrown ? `${n}%` : '–'));
  const ringLabel = document.createElement('small');
  ringLabel.textContent = 'accuracy';
  ring.append(ringNum, ringLabel);
  const aimText = document.createElement('div');
  aimText.className = 'aim-text';
  const hits = line('aim-line', '');
  hits.append(Object.assign(document.createElement('b'), { textContent: pretty(s.hits) }), ' hits of ', Object.assign(document.createElement('b'), { textContent: pretty(s.thrown) }), ' darts');
  const streak = line('aim-line', '');
  streak.append('Best streak ', Object.assign(document.createElement('b'), { textContent: formatNumber(s.bestStreak) }), ' in a row');
  aimText.append(hits, streak);
  $('stats-aim').replaceChildren(ring, aimText);

  // career
  $('stats-list').replaceChildren(
    statTile({ icon: STAT_ICONS.games, color: '#c4b5fd', label: 'Games played', value: s.games }),
    statTile({ icon: STAT_ICONS.monster, color: '#86efac', label: 'Monsters killed', value: s.kills }),
    statTile({ icon: STAT_ICONS.burst, color: '#fca5a5', label: 'Most kills in a game', value: s.mostKills }),
    statTile({ icon: STAT_ICONS.avg, color: '#67e8f9', label: 'Avg kills per game', value: perGame(s.kills) }),
    statTile({ icon: STAT_ICONS.target, color: '#fdba74', label: 'Darts thrown', value: s.thrown }),
    statTile({ icon: STAT_ICONS.avg, color: '#facc15', label: 'Avg coins per game', value: perGame(s.coins), format: formatCoins }),
    statTile({ icon: 'coin', color: '#facc15', label: 'Dart coins earned', value: s.coins, format: formatCoins, cls: 'wide coins-tile' }),
  );

  // today's paid games: a dot each
  const left = paidGamesLeft();
  const used = PAID_GAMES - left;
  const dots = document.createElement('span');
  dots.className = 'today-dots';
  dots.setAttribute('aria-label', `${used} of ${PAID_GAMES} paid games played today`);
  for (let i = 0; i < PAID_GAMES; i++) dots.append(Object.assign(document.createElement('i'), { className: i < used ? 'on' : '' }));
  const text = line('today-text', left ? `${games(left)} left today that pay dart coins.` : 'No paid games left: come back tomorrow!');
  const title = line('today-title', 'Paid games today');
  $('stats-today').replaceChildren(title, dots, text);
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

// ------------------------------------------------------------------ sending coins

function lockedNote(): string {
  const locked = lockedCoins();
  return locked ? `${formatNumber(locked)} more locked in coins you sent, until they're accepted or come back.` : '';
}

function timeLeft(ms: number): string {
  const h = Math.max(0, Math.ceil(ms / 3_600_000));
  return h > 1 ? `${h} hours left` : 'less than an hour left';
}

async function copyLink(url: string, input?: HTMLInputElement) {
  try {
    await navigator.clipboard.writeText(url);
    toast('Link copied');
  } catch {
    input?.select();
  }
}

/** amount and receiver waiting for the player's confirmation */
let sendAmount = 0;
let sendTo = '';

function sendStep(step: 'form' | 'confirm' | 'done') {
  $('send-form').classList.toggle('hidden', step !== 'form');
  $('send-confirm').classList.toggle('hidden', step !== 'confirm');
  $('send-done').classList.toggle('hidden', step !== 'done');
}

function renderSend(message = '') {
  $('send-coins').textContent = formatNumber(spendableCoins());
  $('send-locked').textContent = lockedNote();
  $('send-status').textContent = message;
  const now = Date.now();
  $('send-list').replaceChildren(
    ...getOutgoing().map((t) => {
      const li = document.createElement('li');
      const info = document.createElement('div');
      info.className = 'send-info';
      const what = document.createElement('b');
      what.textContent = `${formatNumber(t.amount)} coins sent${t.to ? ` to ${t.to}` : ''}`;
      const when = document.createElement('small');
      when.textContent = t.expiresAt > now ? `Waiting to be accepted · ${timeLeft(t.expiresAt - now)}` : 'Expired: checking…';
      info.append(what, when);
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.textContent = 'Copy link';
      copy.onclick = () => void copyLink(giftLink(t));
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.textContent = 'Take back';
      cancel.onclick = async () => {
        cancel.disabled = true;
        try {
          const v = await cancelTransfer(t.id);
          renderSend(v.status === 'accepted' ? 'Too late: those coins were already accepted.' : `${formatNumber(t.amount)} coins are back.`);
        } catch (e) {
          renderSend((e as Error).message);
        }
      };
      li.append(info, copy, cancel);
      return li;
    }),
  );
}

/** Settles sent transfers in the background and says what came of them. */
async function checkTransfers() {
  if (!getOutgoing().length) return;
  const { sent, returned } = await settleTransfers();
  const news = [sent && `${formatNumber(sent)} coins you sent were accepted.`, returned && `${formatNumber(returned)} unaccepted coins came back to you.`].filter(Boolean);
  if (news.length) toast(news.join(' '), 5000);
  if (!$('screen-menu').classList.contains('hidden')) $('menu-coins').textContent = formatCoins(spendableCoins());
  if (!$('screen-send').classList.contains('hidden')) renderSend();
}

$('btn-send').onclick = () => {
  $<HTMLInputElement>('send-amount').value = '';
  $<HTMLInputElement>('send-to').value = '';
  for (const f of ['send-amount', 'send-to']) $(f).removeAttribute('aria-invalid');
  $('send-error').textContent = '';
  sendStep('form');
  renderSend();
  show('send');
  void checkTransfers();
};

$('btn-send-all').onclick = () => {
  $<HTMLInputElement>('send-amount').value = String(Math.min(MAX_TRANSFER, spendableCoins()));
};

$('send-form').onsubmit = (e) => {
  e.preventDefault();
  const raw = $<HTMLInputElement>('send-amount').value.replace(/[\s,._]/g, '');
  const amount = /^\d+$/.test(raw) ? Number(raw) : NaN;
  const error =
    !Number.isInteger(amount) || amount < 1
      ? 'Enter a whole number of coins.'
      : amount > spendableCoins()
        ? `You have ${formatNumber(spendableCoins())} coins you can send.`
        : amount > MAX_TRANSFER
          ? `At most ${formatNumber(MAX_TRANSFER)} coins at a time.`
          : '';
  const rawTo = normalizePlayerName($<HTMLInputElement>('send-to').value);
  const to = rawTo ? validatePlayerName(rawTo) : null;
  $('send-error').textContent = error || (to && !to.ok ? `Their name: ${to.error}` : '');
  $('send-amount').setAttribute('aria-invalid', String(!!error));
  $('send-to').setAttribute('aria-invalid', String(!!to && !to.ok));
  if (error || (to && !to.ok)) return;
  sendAmount = amount;
  sendTo = to?.ok ? to.name : '';
  const toWhom = sendTo ? ` to ${sendTo}` : '';
  $('send-confirm-text').textContent = `Send ${formatNumber(amount)} dart coins${toWhom}? They're locked until the other player accepts them. If they don't within 48 hours, the coins come back to you.`;
  sendStep('confirm');
};

$('btn-send-no').onclick = () => sendStep('form');

$('btn-send-yes').onclick = async () => {
  const yes = $<HTMLButtonElement>('btn-send-yes');
  yes.disabled = true;
  $('send-status').textContent = 'Creating the link…';
  try {
    const url = await sendCoins(sendAmount, getPlayerName() ?? '', sendTo);
    $<HTMLInputElement>('send-link').value = url;
    $('send-done-text').textContent = sendTo
      ? `Send this link to ${sendTo}: it gives them ${formatNumber(sendAmount)} dart coins.`
      : `Send this link to the player who should get ${formatNumber(sendAmount)} dart coins.`;
    $('btn-send-share').classList.toggle('hidden', !navigator.share);
    sendStep('done');
    renderSend();
  } catch (e) {
    sendStep('form');
    renderSend((e as Error).message);
  } finally {
    yes.disabled = false;
  }
};

$('btn-send-copy').onclick = () => void copyLink($<HTMLInputElement>('send-link').value, $<HTMLInputElement>('send-link'));
$('btn-send-share').onclick = () => {
  void navigator.share?.({ title: 'Dart the Monsters', text: 'Dart coins for you!', url: $<HTMLInputElement>('send-link').value });
};

/** Shows a received gift link: who sent how much, with Accept and Decline. */
async function openGift(g: { sender: string; id: string; secret: string }) {
  show('gift');
  const text = $('gift-text');
  const actions = $('gift-actions');
  const status = $('gift-status');
  actions.classList.add('hidden');
  status.textContent = '';
  if (isOwnGift(g.sender)) {
    text.textContent = 'This is a link to coins you sent. Send it to the other player: they accept the coins with it.';
    return;
  }
  try {
    const v = await giftStatus(g.sender, g.id);
    const coins = `${formatNumber(v.amount)} dart coins`;
    if (v.status === 'accepted') text.textContent = `These ${coins} were already accepted.`;
    else if (v.status === 'reverted') text.textContent = `This transfer of ${coins} was cancelled or has expired.`;
    else {
      text.textContent = v.to ? `${v.from} sent ${coins} to ${v.to}.` : `${v.from} sent you ${coins}.`;
      actions.classList.remove('hidden');
    }
  } catch (e) {
    text.textContent = (e as Error).message;
    return;
  }
  const done = (msg: string) => {
    actions.classList.add('hidden');
    status.textContent = msg;
  };
  const busy = (on: boolean) => {
    for (const b of actions.querySelectorAll('button')) b.disabled = on;
  };
  $('btn-gift-accept').onclick = async () => {
    busy(true);
    try {
      const v = await acceptGift(g);
      done(`${formatNumber(v.amount)} dart coins are yours!`);
      sfx.coinsDone();
    } catch (e) {
      status.textContent = (e as Error).message;
    } finally {
      busy(false);
    }
  };
  $('btn-gift-decline').onclick = async () => {
    busy(true);
    try {
      await declineGift(g);
      done('Declined: the coins go back to the sender.');
    } catch (e) {
      status.textContent = (e as Error).message;
    } finally {
      busy(false);
    }
  };
}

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
void checkTransfers();
window.addEventListener('online', () => {
  void flushPendingScore();
  void checkTransfers();
});

const params = new URLSearchParams(location.search);
const deepLink = params.get('join');
const gift = parseGift(location.search, location.hash);
if (gift) {
  history.replaceState(null, '', location.pathname); // the secret leaves the address bar
  void openGift(gift);
} else if (deepLink) {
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
