import { sfx } from './audio.ts';
import { getBest, submitScore } from '../storage.ts';
import { exitedEdge, fromWire, toWire, type Edge, type LinkConfig, type NetMsg, type Role } from '../net/link.ts';
import {
  ATTACK_Y,
  chargedSpeed,
  DART,
  DRAIN_PER_MONSTER,
  INTERMISSION,
  INVULN_AFTER_LIFE_LOST,
  LIVES,
  PLAYER_Y_FROM_BOTTOM,
  SPAWN_Y,
  WORLD_H,
} from './constants.ts';
import { MouseKeyInput, SwipeInput, type Throw } from './input.ts';
import { ARM, armExtend, armTarget, skinHand, skinShoulder, stepArm } from './skins/draw.ts';
import { getSkinId, LoadedSkin, skinById } from './skins/index.ts';
import { findHit, persp } from './hit.ts';
import { abilitiesUpgraded, recordWaveCleared } from './progress.ts';
import { activeBadges, addCoins, coinsForWave, ENHANCED, formatCoins, getTiers, playerStats, type Badge, type Tiers } from './upgrades.ts';
import { render } from './render.ts';
import { BLAST_LIFE, type Blast, type Dart, type DartOwner, type FloatText, type Monster, type Particle } from './types.ts';
import { KIND_STATS, pickKind, spawnTimes, waveConfig, type WaveConfig } from './waves.ts';

export interface Partner {
  role: Role;
  cfg: LinkConfig;
  /** my screen edge that touches the partner's screen */
  edge: Edge;
  send(msg: NetMsg): void;
}

export interface PartnerStats {
  score: number;
  lives: number;
  health: number;
  over: boolean;
}

export interface GameEvents {
  /** the local player ran out of lives */
  onOver(score: number, newHigh: boolean): void;
  /** multiplayer: both players are out */
  onAllOver(): void;
  /** called every frame, e.g. to update DOM ability buttons */
  onFrame(game: Game): void;
}

export type GameState = 'idle' | 'intermission' | 'playing' | 'waiting' | 'over';

/** Perspective: things near the top (far away) are drawn smaller. */

export class Game {
  readonly H = WORLD_H;
  W = 600;
  /** CSS px per world unit */
  scale = 1;
  dpr = 1;
  safeTop = 0;

  state: GameState = 'idle';
  paused = false;
  time = 0;

  wave = 0;
  waveCfg: WaveConfig = waveConfig(1);
  private spawnQueue: number[] = [];
  private waveTime = 0;
  private pendingWave = 0;
  intermissionLeft = 0;

  monsters: Monster[] = [];
  darts: Dart[] = [];
  particles: Particle[] = [];
  texts: FloatText[] = [];

  health = 100;
  lives = LIVES;
  score = 0;
  best = getBest();
  invuln = 0;
  healCharge = 0;
  multiCharge = 0;
  slowCharge = 0;
  /** seconds of slow time left; monsters move at (1 - factor) speed meanwhile */
  slowLeft = 0;
  /** shop tiers and the wave-8 enhancement, read when a game starts */
  tiers: Tiers = getTiers();
  enhanced = abilitiesUpgraded();
  /** ability values and dart powers that follow from them */
  abilities = playerStats(this.enhanced, this.tiers);
  /** what's active, for the HUD */
  badges: Badge[] = activeBadges(this.enhanced, this.tiers);
  /** game time the abilities were enhanced (wave 8), for the 2s glow */
  enhancedAt = -Infinity;
  /** dart coins earned this game */
  coinsEarned = 0;
  /** points scored since the current wave started (kills, assists, the clear bonus): pays its coins */
  private waveScore = 0;
  blasts: Blast[] = [];
  multiArmed = false;
  hurtFlash = 0;
  shake = 0;
  banner: { text: string; sub?: string; life: number; max: number } | null = null;

  skin = new LoadedSkin(skinById(getSkinId()));
  /** current arm angle, eased toward aim / throw / rest */
  armAngle = this.skin.def.restAngle;
  /** 1 right after a throw, decays to 0 */
  throwAnim = 0;
  private throwAngle = 0;
  /** seconds until a new dart appears in the hand */
  reload = 0;

  partner: Partner | null = null;
  partnerStats: PartnerStats = { score: 0, lives: LIVES, health: 100, over: false };
  private partnerCleared = 0;
  private localCleared = 0;
  private statsTimer = 0;

  readonly input: SwipeInput;
  /** desktop: aim with the mouse, hold Space to charge a throw */
  readonly keys: MouseKeyInput;
  readonly ctx: CanvasRenderingContext2D;
  private throwCd = 0;
  /** a keyboard throw released during the cooldown, fired as soon as it ends */
  private queuedThrow: Throw | null = null;
  private nextId = 1;
  private lastFrame = 0;
  private raf = 0;

  constructor(
    readonly canvas: HTMLCanvasElement,
    private events: GameEvents,
  ) {
    this.ctx = canvas.getContext('2d')!;
    this.input = new SwipeInput(canvas);
    this.input.onThrow = this.onThrow;
    this.keys = new MouseKeyInput(
      canvas,
      () => {
        const r = canvas.getBoundingClientRect();
        const s = this.shoulder;
        return { x: r.left + s.x * this.scale, y: r.top + s.y * this.scale };
      },
      () => this.active && !this.paused,
    );
    this.keys.onThrow = this.onThrow;
    window.addEventListener('resize', this.resize);
    window.visualViewport?.addEventListener('resize', this.resize);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && !this.partner && this.state !== 'over' && this.state !== 'idle') this.paused = true;
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'h' || e.key === 'H') this.useHeal();
      else if (e.key === 'm' || e.key === 'M') this.toggleMulti();
      else if (e.key === 't' || e.key === 'T') this.useSlow();
      else if ((e.key === 'p' || e.key === 'P' || e.key === 'Escape') && !this.partner) this.paused = !this.paused;
    });
    canvas.addEventListener('pointerdown', () => {
      sfx.unlock();
      if (this.paused) this.paused = false;
    });
    this.resize();
    this.raf = requestAnimationFrame(this.frame);
  }

  get playerX() {
    return this.W / 2;
  }
  get playerY() {
    return this.H - PLAYER_Y_FROM_BOTTOM;
  }
  /** Right shoulder in world coordinates. */
  get shoulder() {
    return skinShoulder(this.skin.def, this.playerX, this.playerY);
  }

  /** Arm reach factor: cocked back while aiming, extended right after a throw. */
  get armExtend() {
    return armExtend((!!this.input.aim || this.keys.charging) && this.active, this.throwAnim);
  }

  /** Current aim (CSS px from the player): a swipe in progress, else the mouse pointer. */
  get aim() {
    return this.input.aim ?? this.keys.aim;
  }

  hand(angle = this.armAngle, extend = this.armExtend) {
    return skinHand(this.skin.def, this.playerX, this.playerY, angle, extend);
  }

  setSkin(id: string) {
    this.skin = new LoadedSkin(skinById(id));
    this.armAngle = this.skin.def.restAngle;
  }

  get active() {
    return this.state === 'playing' || this.state === 'intermission' || this.state === 'waiting';
  }

  resize = () => {
    const cssW = window.innerWidth;
    const cssH = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.round(cssW * this.dpr);
    this.canvas.height = Math.round(cssH * this.dpr);
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;
    this.scale = cssH / WORLD_H;
    this.W = cssW / this.scale;
    const sat = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sat')) || 0;
    this.safeTop = sat / this.scale;
    for (const m of this.monsters) {
      m.baseX = Math.min(this.W - m.radius, Math.max(m.radius, m.baseX));
      m.attackX = Math.min(this.W - m.radius, Math.max(m.radius, m.attackX));
    }
  };

  // ---------------------------------------------------------------- lifecycle

  start(partner: Partner | null) {
    this.partner = partner;
    this.partnerStats = { score: 0, lives: LIVES, health: 100, over: false };
    this.partnerCleared = 0;
    this.localCleared = 0;
    this.monsters = [];
    this.darts = [];
    this.particles = [];
    this.texts = [];
    this.health = 100;
    this.lives = LIVES;
    this.score = 0;
    this.best = getBest();
    this.invuln = 0;
    this.healCharge = 0;
    this.multiCharge = 0;
    this.slowCharge = 0;
    this.slowLeft = 0;
    this.coinsEarned = 0;
    this.blasts = [];
    this.enhancedAt = -Infinity;
    this.tiers = getTiers();
    this.enhanced = abilitiesUpgraded();
    this.refreshStats();
    this.multiArmed = false;
    this.paused = false;
    this.wave = 0;
    this.state = 'idle';
    this.queueWave(1, 'Get ready!');
    this.sendStats();
  }

  stop() {
    this.state = 'idle';
    this.paused = false;
    this.queuedThrow = null;
    this.partner = null;
    this.monsters = [];
    this.darts = [];
    this.banner = null;
  }

  private queueWave(n: number, sub?: string) {
    this.wave = n;
    this.waveCfg = waveConfig(n);
    if (this.state === 'over') return; // spectating: just track the wave number
    this.pendingWave = n;
    this.intermissionLeft = INTERMISSION;
    this.state = 'intermission';
    this.showBanner(`Wave ${n}`, sub ?? `${this.waveCfg.count} monsters incoming`, INTERMISSION + 0.8);
  }

  private startWave() {
    this.waveCfg = waveConfig(this.pendingWave);
    this.spawnQueue = spawnTimes(this.waveCfg);
    this.waveTime = 0;
    this.waveScore = 0;
    this.state = 'playing';
    sfx.wave();
  }

  private onLocalCleared() {
    this.localCleared = this.wave;
    const bonus = 50 * this.wave;
    this.addScore(bonus);
    // below the wave banner (title, details, countdown end around 0.51)
    this.texts.push({ x: this.W / 2, y: this.H * 0.58, text: `Wave clear +${bonus}`, life: 1.6, color: '#fde68a' });
    const coins = coinsForWave(this.wave, this.waveScore);
    addCoins(coins);
    this.coinsEarned += coins;
    this.texts.push({ x: this.W / 2, y: this.H * 0.62, text: `+${formatCoins(coins)} dart coins`, life: 1.8, color: '#facc15', rise: 30 });
    const news = this.recordProgress();
    if (!this.partner) {
      this.queueWave(this.wave + 1, news ?? undefined);
      return;
    }
    this.state = 'waiting';
    this.showBanner('Wave cleared!', news ?? 'Waiting for your partner…', 999);
    if (this.partner.role === 'guest') this.partner.send({ t: 'cleared', n: this.wave });
    else this.hostCheckAdvance();
  }

  /**
   * Saves the cleared wave and applies what it unlocks right away (an ability
   * upgrade counts for the rest of this game too). Shows a short title for each
   * unlock and returns the details for the wave banner, or null if nothing new.
   */
  private recordProgress(): string | null {
    const { skins, upgraded } = recordWaveCleared(this.wave);
    const news: { title: string; detail: string }[] = [];
    if (upgraded) {
      this.enhanced = true;
      this.enhancedAt = this.time;
      this.refreshStats();
      const { heal, multi } = this.abilities;
      news.push({ title: 'Abilities upgraded!', detail: `Heal ${heal.amount}% · ${multi.count} darts · ${Math.round((ENHANCED.rechargeSpeed - 1) * 100)}% faster` });
    }
    for (const id of skins) news.push({ title: `${skinById(id).name} unlocked!`, detail: 'Pick it on the menu' });
    if (!news.length) return null;
    sfx.multi();
    news.forEach((n, i) => this.texts.push({ x: this.W / 2, y: this.H * (0.66 + 0.05 * i), text: n.title, life: 3.5, color: '#86efac', rise: 8 }));
    return news.map((n) => n.detail).join(' · ');
  }

  private refreshStats() {
    this.abilities = playerStats(this.enhanced, this.tiers);
    this.badges = activeBadges(this.enhanced, this.tiers);
  }

  /** Host decides when the next wave starts: once both players cleared (or are out). */
  private hostCheckAdvance() {
    const p = this.partner;
    if (!p || p.role !== 'host') return;
    const meDone = this.state === 'over' || this.localCleared >= this.wave;
    const partnerDone = this.partnerStats.over || this.partnerCleared >= this.wave;
    if (this.state === 'over' && this.partnerStats.over) return;
    if (meDone && partnerDone) {
      const n = this.wave + 1;
      p.send({ t: 'wave', n });
      this.queueWave(n);
    }
  }

  private gameOver() {
    this.state = 'over';
    this.multiArmed = false;
    for (const m of this.monsters) this.burst(m.x, m.y, `hsl(${m.hue} 70% 60%)`, 10);
    this.monsters = [];
    this.banner = null;
    const high = submitScore(this.score);
    this.best = getBest();
    this.sendStats();
    this.events.onOver(this.score, high);
    if (this.partner) {
      if (this.partnerStats.over) this.events.onAllOver();
      else this.hostCheckAdvance();
    }
  }

  // ---------------------------------------------------------------- network

  handleNet(msg: NetMsg) {
    switch (msg.t) {
      case 'dart': {
        const p = this.partner;
        if (!p) return;
        const e = fromWire(p.cfg.layout, p.edge, msg.d, this.W);
        this.darts.push({ ...e, px: e.x, py: e.y, owner: 'partner', angle: Math.atan2(e.vy, e.vx), dropped: 0 });
        break;
      }
      case 'credit':
        this.addScore(msg.pts);
        this.texts.push({ x: this.playerX, y: this.playerY - 120, text: `+${msg.pts} assist`, life: 1, color: '#7dd3fc' });
        break;
      case 'wave':
        if (this.partner?.role === 'guest' && msg.n > this.wave) this.queueWave(msg.n);
        break;
      case 'cleared':
        this.partnerCleared = Math.max(this.partnerCleared, msg.n);
        this.hostCheckAdvance();
        break;
      case 'stats': {
        const wasOver = this.partnerStats.over;
        this.partnerStats = { score: msg.score, lives: msg.lives, health: msg.health, over: msg.over };
        if (msg.over && !wasOver) {
          this.texts.push({ x: this.W / 2, y: this.H * 0.35, text: 'Partner is out!', life: 2, color: '#fca5a5' });
          if (this.state === 'over') this.events.onAllOver();
          else this.hostCheckAdvance();
        }
        break;
      }
      default:
        break;
    }
  }

  /** Partner disconnected: carry on solo. */
  dropPartner() {
    this.partner = null;
    if (this.state === 'waiting') this.queueWave(this.wave + 1);
  }

  private sendStats() {
    this.partner?.send({
      t: 'stats',
      score: Math.floor(this.score),
      lives: this.lives,
      health: Math.round(this.health),
      over: this.state === 'over',
    });
  }

  // ---------------------------------------------------------------- abilities

  useHeal() {
    if (!this.active || this.healCharge < 1 || this.paused) return;
    this.healCharge = 0;
    const { amount } = this.abilities.heal;
    this.health = Math.min(100, this.health + amount);
    this.burst(this.playerX, this.playerY, '#4ade80', 28, 260);
    this.texts.push({ x: this.playerX, y: this.playerY - 80, text: `+${amount}%`, life: 1.2, color: '#4ade80' });
    sfx.heal();
    this.sendStats();
  }

  /** Slow time (bought in the shop): monsters move slower for a few seconds. */
  /** Slow time can be used: bought, charged, not running, and a wave is on. */
  get slowReady() {
    return !!this.abilities.slow && this.state === 'playing' && this.slowCharge >= 1 && !this.paused && this.slowLeft <= 0;
  }

  useSlow() {
    const slow = this.abilities.slow;
    if (!slow || !this.slowReady) return;
    this.slowCharge = 0;
    this.slowLeft = slow.duration;
    this.texts.push({ x: this.playerX, y: this.playerY - 80, text: `Slow ${slow.factor * 100}%`, life: 1.2, color: '#c4b5fd' });
    sfx.slow();
  }

  /** 1 normally; slower while slow time is on. Applies to monsters, spawns and their attacks. */
  get timeScale() {
    return this.slowLeft > 0 && this.abilities.slow ? 1 - this.abilities.slow.factor : 1;
  }

  toggleMulti() {
    if (!this.active || this.multiCharge < 1 || this.paused) return;
    this.multiArmed = !this.multiArmed;
    if (this.multiArmed) sfx.multi();
  }

  // ---------------------------------------------------------------- throwing

  private onThrow = (t: Throw) => {
    if (!this.active || this.paused) return;
    if (this.throwCd > 0) {
      // A swipe can be redone, but a Space press shouldn't just vanish: keep it.
      if (t.charge !== undefined) this.queuedThrow = t;
      return;
    }
    this.queuedThrow = null;
    this.throwCd = DART.cooldown;
    const speed =
      t.charge === undefined
        ? Math.min(DART.maxSpeed, Math.max(DART.minSpeed, (t.speed / this.scale) * DART.throwGain))
        : chargedSpeed(t.charge);
    const angle = Math.atan2(t.dy, t.dx);
    this.throwAngle = angle;
    this.armAngle = angle;
    this.throwAnim = 1;
    this.reload = ARM.reload;
    if (this.multiArmed) {
      this.multiArmed = false;
      this.multiCharge = 0;
      const { count, spread } = this.abilities.multi;
      for (let i = 0; i < count; i++) this.spawnDart(angle - spread / 2 + (spread * i) / (count - 1), speed, 'me');
      sfx.multi();
    } else {
      this.spawnDart(angle, speed, 'me');
      sfx.throw();
    }
  };

  private spawnDart(angle: number, speed: number, owner: DartOwner) {
    const h = this.hand(this.throwAngle, 1.18);
    const x = h.x + Math.cos(angle) * 12;
    const y = h.y + Math.sin(angle) * 12;
    const powers = owner === 'me' ? { pierce: this.abilities.pierce, explode: this.abilities.explode ?? undefined } : {};
    const d: Dart = { x, y, px: x, py: y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, owner, angle, dropped: 0, ...powers };
    // The dart appears at the hand, an arm's length out. Sweep that first stretch
    // from the shoulder along this dart's own direction (fan darts each have
    // their own), so a monster within the arm's swing (they stop right next to
    // the player) is hit instead of being skipped over.
    const s = this.shoulder;
    const reach = Math.hypot(x - s.x, y - s.y);
    const ex = s.x + Math.cos(angle) * reach;
    const ey = s.y + Math.sin(angle) * reach;
    const len2 = reach * reach || 1;
    // the hit lands where the dart meets the monster, not out at the hand
    const contact = (m: Monster) => {
      const t = Math.min(1, Math.max(0, ((m.x - s.x) * (ex - s.x) + (m.y - s.y) * (ey - s.y)) / len2));
      return { x: s.x + (ex - s.x) * t, y: s.y + (ey - s.y) * t };
    };
    if (this.sweep(d, { px: s.x, py: s.y, x: ex, y: ey }, contact)) this.darts.push(d);
  }

  /**
   * Strikes whatever dart `d` meets along `seg`, then keeps testing the same
   * stretch while it pierces (the monster it killed is gone, so the next one
   * is found). Returns true when the dart flies on.
   */
  private sweep(d: Dart, seg: { px: number; py: number; x: number; y: number }, at: (m: Monster) => { x: number; y: number }): boolean {
    for (let hit = findHit(this.monsters, seg); hit; hit = findHit(this.monsters, seg)) {
      const p = at(hit);
      if (!this.strike(hit, d, p.x, p.y)) return false;
    }
    return true;
  }

  /**
   * Dart `d` hits `m` at (x, y): damage, then the dart's powers. Returns true
   * when the dart flies on: a piercing dart that just killed its target.
   */
  private strike(m: Monster, d: Dart, x: number, y: number): boolean {
    this.hitMonster(m, d, x, y);
    if (d.explode) this.explode(x, y, d); // can finish off m too
    if (m.hp <= 0 && d.pierce) {
      d.pierce--;
      return true;
    }
    return false;
  }

  /** Exploding darts: everything in the inner radius dies, the outer ring takes 1 damage. */
  private explode(x: number, y: number, d: Dart) {
    const { kill, damage } = d.explode!;
    this.blasts.push({ x, y, kill, damage, life: BLAST_LIFE });
    this.burst(x, y, '#fb923c', 22, 320);
    this.shake = Math.max(this.shake, 6);
    sfx.boom();
    for (const m of this.monsters.slice()) {
      if (m.hp <= 0 || m.y < -m.radius) continue; // already killed, or not on screen yet
      const gap = Math.hypot(m.x - x, m.y - y) - m.radius * persp(m.y);
      if (gap <= kill) this.hitMonster(m, d, m.x, m.y, m.hp);
      else if (gap <= damage) this.hitMonster(m, d, m.x, m.y, 1);
    }
  }

  // ---------------------------------------------------------------- simulation

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.05, this.lastFrame ? (now - this.lastFrame) / 1000 : 0);
    this.lastFrame = now;
    if (!this.paused) this.update(dt);
    // a Space charge doesn't carry over a pause or the end of a game
    if (this.paused || !this.active) {
      this.keys.cancel();
      this.queuedThrow = null;
    }
    render(this);
    this.events.onFrame(this);
  };

  update(dt: number) {
    this.time += dt;
    this.throwCd -= dt;
    if (this.queuedThrow && this.throwCd <= 0) this.onThrow(this.queuedThrow);
    this.hurtFlash = Math.max(0, this.hurtFlash - dt * 2);
    this.shake = Math.max(0, this.shake - dt * 30);
    this.invuln = Math.max(0, this.invuln - dt);
    this.updateArm(dt);
    if (this.banner) {
      this.banner.life -= dt;
      if (this.banner.life <= 0) this.banner = null;
    }

    if (this.active) {
      this.healCharge = Math.min(1, this.healCharge + dt / this.abilities.heal.chargeTime);
      this.multiCharge = Math.min(1, this.multiCharge + dt / this.abilities.multi.chargeTime);
      const slow = this.abilities.slow;
      if (slow && this.slowLeft <= 0) this.slowCharge = Math.min(1, this.slowCharge + dt / slow.chargeTime);
    }
    const ts = this.timeScale; // before counting down, so the last frame is still slowed
    this.slowLeft = Math.max(0, this.slowLeft - dt);

    if (this.state === 'intermission') {
      this.intermissionLeft -= dt;
      if (this.intermissionLeft <= 0) this.startWave();
    }

    if (this.state === 'playing') {
      this.waveTime += dt * ts;
      while (this.spawnQueue.length && this.spawnQueue[0] <= this.waveTime) {
        this.spawnQueue.shift();
        this.spawnMonster();
      }
    }

    for (const m of this.monsters) m.hitFlash = Math.max(0, m.hitFlash - dt); // real time, not slowed
    this.updateMonsters(dt * ts);
    this.updateDarts(dt);
    this.updateEffects(dt);

    if (this.state === 'playing' && this.spawnQueue.length === 0 && this.monsters.length === 0) this.onLocalCleared();

    if (this.partner) {
      this.statsTimer -= dt;
      if (this.statsTimer <= 0) {
        this.statsTimer = 0.4;
        this.sendStats();
      }
    }
  }

  private updateArm(dt: number) {
    this.throwAnim = Math.max(0, this.throwAnim - dt / ARM.throwTime);
    this.reload = Math.max(0, this.reload - dt);
    const aim = this.active ? this.aim : null;
    const target = armTarget(this.skin.def.restAngle, this.time, aim, this.throwAnim, this.throwAngle);
    this.armAngle = stepArm(this.armAngle, target, dt);
  }

  private spawnMonster() {
    const cfg = this.waveCfg;
    const kind = pickKind(cfg);
    const st = KIND_STATS[kind];
    const r = st.radius;
    const x = r + Math.random() * Math.max(1, this.W - 2 * r);
    const spread = Math.min(this.W * 0.8, 340);
    this.monsters.push({
      id: this.nextId++,
      kind,
      x,
      y: SPAWN_Y - Math.random() * 30,
      baseX: x,
      speed: (cfg.speedMin + Math.random() * (cfg.speedMax - cfg.speedMin)) * st.speedMul,
      radius: r,
      hp: st.hp,
      maxHp: st.hp,
      hue: kind === 'tank' ? 270 + Math.random() * 30 : kind === 'fast' ? 0 + Math.random() * 40 : 90 + Math.random() * 120,
      wobbleAmp: 10 + Math.random() * 40,
      wobbleFreq: 1 + Math.random() * 2.5,
      phase: Math.random() * Math.PI * 2,
      attacking: false,
      attackX: Math.min(this.W - r, Math.max(r, this.playerX + (Math.random() - 0.5) * spread)),
      attackY: ATTACK_Y + Math.random() * 45,
      hitFlash: 0,
    });
  }

  private updateMonsters(dt: number) {
    let attackers = 0;
    for (const m of this.monsters) {
      if (!m.attacking) {
        const prog = Math.min(1, Math.max(0, m.y / ATTACK_Y));
        m.y += m.speed * (0.7 + 0.6 * prog) * dt;
        // drift toward the player as they get closer
        m.baseX += (m.attackX - m.baseX) * Math.min(1, dt * prog * 1.2);
        m.x = m.baseX + Math.sin(this.time * m.wobbleFreq + m.phase) * m.wobbleAmp * (1 - prog);
        if (m.y >= m.attackY) {
          m.attacking = true;
          m.y = m.attackY;
        }
      } else {
        attackers++;
        m.x = m.attackX + Math.sin(this.time * 22 + m.phase) * 2.5;
      }
    }

    if (attackers > 0 && this.state !== 'over' && this.state !== 'idle' && this.invuln <= 0) {
      const before = this.health;
      this.health -= attackers * DRAIN_PER_MONSTER * dt;
      this.hurtFlash = Math.min(1, this.hurtFlash + dt * 3);
      if (Math.floor(before / 10) !== Math.floor(this.health / 10)) sfx.hurt();
      if (this.health <= 0) this.loseLife();
    }
  }

  private loseLife() {
    this.lives--;
    this.health = 0;
    this.shake = 14;
    sfx.lifeLost();
    if (this.lives <= 0) {
      this.gameOver();
      return;
    }
    this.health = 100;
    this.invuln = INVULN_AFTER_LIFE_LOST;
    // shockwave clears the monsters that got through
    this.monsters = this.monsters.filter((m) => {
      if (!m.attacking) return true;
      this.burst(m.x, m.y, `hsl(${m.hue} 70% 60%)`, 14);
      return false;
    });
    this.showBanner('Life lost!', `${this.lives} ${this.lives === 1 ? 'life' : 'lives'} left`, 1.8);
    this.sendStats();
  }

  private updateDarts(dt: number) {
    const keep: Dart[] = [];
    for (const d of this.darts) {
      if (d.dropped > 0) {
        d.dropped -= dt;
        if (d.dropped > 0) keep.push(d);
        continue;
      }
      d.px = d.x;
      d.py = d.y;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      const k = Math.exp(-DART.drag * dt);
      d.vx *= k;
      d.vy *= k;
      d.angle = Math.atan2(d.vy, d.vx);

      if (!this.sweep(d, d, () => d)) continue;

      const edge = exitedEdge(d.x, d.y, this.W);
      if (edge) {
        const p = this.partner;
        if (p && edge === p.edge) p.send({ t: 'dart', d: toWire(edge, d.x, d.y, d.vx, d.vy, this.W) });
        continue;
      }

      if (Math.hypot(d.vx, d.vy) < DART.stopSpeed) d.dropped = 0.9;
      keep.push(d);
    }
    this.darts = keep;
  }

  /** Damages `m` (spark at x, y); at 0 hp it dies and is removed. */
  private hitMonster(m: Monster, d: Dart, x = d.x, y = d.y, damage = 1) {
    m.hp -= damage;
    m.hitFlash = 0.12;
    this.burst(x, y, '#fff', 5, 120);
    if (m.hp > 0) {
      sfx.hit();
      return;
    }
    sfx.kill();
    this.monsters = this.monsters.filter((o) => o !== m);
    this.burst(m.x, m.y, `hsl(${m.hue} 75% 60%)`, 18);
    const pts = Math.round(KIND_STATS[m.kind].points * (1 + (this.wave - 1) * 0.15));
    if (d.owner === 'me') {
      this.addScore(pts);
      this.texts.push({ x: m.x, y: m.y, text: `+${pts}`, life: 0.9, color: '#fde68a' });
    } else {
      this.partner?.send({ t: 'credit', pts });
      this.texts.push({ x: m.x, y: m.y, text: `+${pts}`, life: 0.9, color: '#7dd3fc' });
    }
  }

  private addScore(pts: number) {
    if (this.state === 'over') return;
    this.score += pts;
    this.waveScore += pts;
    if (this.score > this.best) this.best = this.score;
  }

  private updateEffects(dt: number) {
    for (const b of this.blasts) b.life -= dt;
    this.blasts = this.blasts.filter((b) => b.life > 0);
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.94;
      p.vy *= 0.94;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
    for (const t of this.texts) {
      t.life -= dt;
      t.y -= (t.rise ?? 50) * dt;
    }
    this.texts = this.texts.filter((t) => t.life > 0);
  }

  burst(x: number, y: number, color: string, n: number, speed = 220) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.3 + Math.random() * 0.7);
      const max = 0.4 + Math.random() * 0.5;
      this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: max, max, size: 3 + Math.random() * 5, color });
    }
  }

  showBanner(text: string, sub: string | undefined, life: number) {
    this.banner = { text, sub, life, max: life };
  }

  destroy() {
    cancelAnimationFrame(this.raf);
  }
}
