interface Sample {
  x: number;
  y: number;
  t: number;
}

export interface Throw {
  /** unit direction */
  dx: number;
  dy: number;
  /** finger speed in CSS px/s (swipes) */
  speed: number;
  /** keyboard throws: how long Space was held, 0..1 of a full charge */
  charge?: number;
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

/** Seconds of holding Space for a full-power throw. */
export const FULL_CHARGE = 1;

const typing = (t: EventTarget | null) =>
  t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || (t instanceof HTMLElement && t.isContentEditable);

/**
 * Desktop play: the mouse pointer sets the direction, Space charges and fires.
 * The longer Space is held (up to FULL_CHARGE seconds), the faster and farther
 * the dart flies. Mouse drags still work as swipes (SwipeInput).
 */
export class MouseKeyInput {
  onThrow: (t: Throw) => void = () => {};
  private cursor: { x: number; y: number } | null = null;
  private chargeStart: number | null = null;

  /**
   * @param origin where throws start, in client (CSS) px
   * @param enabled whether Space should throw right now (otherwise it's left alone)
   */
  constructor(
    el: HTMLElement,
    private origin: () => { x: number; y: number },
    private enabled: () => boolean,
  ) {
    el.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse') this.cursor = { x: e.clientX, y: e.clientY };
    });
    el.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse') this.cursor = null;
    });
    window.addEventListener('keydown', this.down);
    window.addEventListener('keyup', this.up);
    window.addEventListener('blur', () => this.cancel());
  }

  /** cursor relative to the throw origin (CSS px); null when the mouse isn't over the game */
  get aim(): { dx: number; dy: number } | null {
    if (!this.cursor) return null;
    const o = this.origin();
    return { dx: this.cursor.x - o.x, dy: this.cursor.y - o.y };
  }

  get charging() {
    return this.chargeStart !== null;
  }

  /** Drops a charge in progress (the game paused or ended while Space was held). */
  cancel() {
    this.chargeStart = null;
  }

  /** 0..1 while Space is held */
  get charge() {
    return this.chargeStart === null ? 0 : Math.min(1, (performance.now() - this.chargeStart) / 1000 / FULL_CHARGE);
  }

  private down = (e: KeyboardEvent) => {
    if (e.code !== 'Space' || typing(e.target) || !this.enabled()) return;
    e.preventDefault(); // no page scroll
    // a focused button (e.g. an ability just clicked) would also be "pressed" by Space
    if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur();
    if (!e.repeat && this.chargeStart === null) this.chargeStart = e.timeStamp;
  };

  private up = (e: KeyboardEvent) => {
    if (e.code !== 'Space' || this.chargeStart === null) return;
    e.preventDefault();
    const charge = Math.min(1, (e.timeStamp - this.chargeStart) / 1000 / FULL_CHARGE);
    this.chargeStart = null;
    const aim = this.aim;
    const len = aim ? Math.hypot(aim.dx, aim.dy) : 0;
    if (!aim || len < 1 || !this.enabled()) return;
    this.onThrow({ dx: aim.dx / len, dy: aim.dy / len, speed: 0, charge });
  };
}
