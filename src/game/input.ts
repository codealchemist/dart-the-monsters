interface Sample {
  x: number;
  y: number;
  t: number;
}

export interface Throw {
  /** unit direction */
  dx: number;
  dy: number;
  /** finger speed in CSS px/s */
  speed: number;
}

/**
 * Turns swipes into throws. Direction and speed come from the last ~90ms of
 * the gesture, so a quick flick at the end is what counts.
 */
export class SwipeInput {
  onThrow: (t: Throw) => void = () => {};
  /** live drag vector (CSS px) for the aim preview; null when idle */
  aim: { dx: number; dy: number } | null = null;

  private samples: Sample[] = [];
  private pointerId: number | null = null;

  constructor(private el: HTMLElement) {
    el.addEventListener('pointerdown', this.down);
    el.addEventListener('pointermove', this.move);
    el.addEventListener('pointerup', this.up);
    el.addEventListener('pointercancel', this.cancel);
  }

  private down = (e: PointerEvent) => {
    if (this.pointerId !== null) return;
    this.pointerId = e.pointerId;
    this.el.setPointerCapture(e.pointerId);
    this.samples = [{ x: e.clientX, y: e.clientY, t: e.timeStamp }];
    this.aim = { dx: 0, dy: 0 };
    e.preventDefault();
  };

  private move = (e: PointerEvent) => {
    if (e.pointerId !== this.pointerId) return;
    const events = e.getCoalescedEvents?.() ?? [e];
    for (const ev of events.length ? events : [e]) this.samples.push({ x: ev.clientX, y: ev.clientY, t: ev.timeStamp });
    const first = this.samples[0];
    // keep the first sample plus a short history
    const cutoff = e.timeStamp - 250;
    this.samples = [first, ...this.samples.slice(1).filter((s) => s.t >= cutoff)];
    this.aim = { dx: e.clientX - first.x, dy: e.clientY - first.y };
  };

  private up = (e: PointerEvent) => {
    if (e.pointerId !== this.pointerId) return;
    this.samples.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
    const t = SwipeInput.evaluate(this.samples);
    this.cancel();
    if (t) this.onThrow(t);
  };

  private cancel = () => {
    this.pointerId = null;
    this.samples = [];
    this.aim = null;
  };

  static evaluate(samples: Sample[]): Throw | null {
    if (samples.length < 2) return null;
    const first = samples[0];
    const last = samples[samples.length - 1];
    const totalX = last.x - first.x;
    const totalY = last.y - first.y;
    const total = Math.hypot(totalX, totalY);
    if (total < 18) return null; // a tap, not a swipe

    let i = samples.length - 1;
    while (i > 0 && last.t - samples[i - 1].t <= 90) i--;
    if (i === samples.length - 1) i = Math.max(0, i - 1);
    const s = samples[i];
    const dt = Math.max(8, last.t - s.t) / 1000;
    let vx = (last.x - s.x) / dt;
    let vy = (last.y - s.y) / dt;
    let speed = Math.hypot(vx, vy);
    if (speed < 50) {
      // finger stopped before release: fall back to the whole gesture
      const whole = Math.max(16, last.t - first.t) / 1000;
      vx = totalX / whole;
      vy = totalY / whole;
      speed = Math.hypot(vx, vy);
    }
    if (speed === 0) return null;
    return { dx: vx / speed, dy: vy / speed, speed };
  }
}
