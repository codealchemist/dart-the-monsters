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

  throw() { this.tone(900, 0.12, 'triangle', 0.06, 300); }
  hit() { this.tone(220, 0.08, 'square', 0.05, 120); }
  kill() { this.tone(520, 0.18, 'sine', 0.09, 1200); }
  hurt() { this.tone(140, 0.2, 'sawtooth', 0.05, 70); }
  heal() { this.tone(400, 0.4, 'sine', 0.08, 900); }
  multi() { this.tone(300, 0.3, 'triangle', 0.08, 1500); }
  lifeLost() { this.tone(300, 0.6, 'sawtooth', 0.08, 50); }
  wave() { this.tone(660, 0.25, 'sine', 0.07, 990); }
}

export const sfx = new Sfx();
