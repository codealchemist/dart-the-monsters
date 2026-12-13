/** Tiny procedural sound effects; no assets needed. */
class Sfx {
  private ctx: AudioContext | null = null;
  muted = false;

  unlock() {
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext();
      } catch {
        return;
      }
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  /** when each burst-prone sound last started */
  private lastStart = new Map<string, number>();

  /** False if `name` started under 40ms ago: a blast that kills ten monsters plays one kill sound, a fan one throw. */
  private once(name: string, gap = 0.04) {
    const t = this.ctx?.currentTime ?? 0;
    if (t - (this.lastStart.get(name) ?? -1) < gap) return false;
    this.lastStart.set(name, t);
    return true;
  }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, slideTo?: number) {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + dur);
  }

  throw() { if (this.once('throw')) this.tone(900, 0.12, 'triangle', 0.06, 300); }
  hit() { if (this.once('hit')) this.tone(220, 0.08, 'square', 0.05, 120); }
  kill() { if (this.once('kill')) this.tone(520, 0.18, 'sine', 0.09, 1200); }
  hurt() { this.tone(140, 0.2, 'sawtooth', 0.05, 70); }
  heal() { this.tone(400, 0.4, 'sine', 0.08, 900); }
  multi() { this.tone(300, 0.3, 'triangle', 0.08, 1500); }
  lifeLost() { this.tone(300, 0.6, 'sawtooth', 0.08, 50); }
  wave() { this.tone(660, 0.25, 'sine', 0.07, 990); }
  slow() { this.tone(500, 0.7, 'sine', 0.08, 120); }
  /** a result line appears */
  tick() { this.tone(880, 0.07, 'triangle', 0.05, 990); }
  /** the coin counter, rising in pitch as it counts (`p` from 0 to 1) */
  coin(p: number) { if (this.once('coin', 0.065)) this.tone(1100 + 700 * p, 0.05, 'square', 0.025); }
  /** the counter lands: a two-note chime */
  coinsDone() {
    this.tone(1319, 0.12, 'triangle', 0.07);
    setTimeout(() => this.tone(1976, 0.3, 'triangle', 0.07), 90);
  }
  boom() { if (this.once('boom')) this.tone(120, 0.35, 'sawtooth', 0.09, 40); }
}

export const sfx = new Sfx();
