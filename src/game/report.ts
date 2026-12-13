/**
 * The results shown between waves, one line at a time, and when a 2-player
 * host may start the next wave. Pure logic: Game plays the sounds and applies
 * what each step reports, so this file can be tested without a canvas.
 */
import { COIN_COUNT_TIME, RESULT_FIRST, RESULT_GAP, RESULT_REST } from './constants.ts';
import { formatNumber } from './upgrades.ts';

/** Something a wave clear unlocked. */
export interface News {
  title: string;
  detail: string;
  /** the wave-8 enhancement: it takes effect when its line shows */
  enhancement?: boolean;
}

/** One line of the wave results, shown `at` seconds after the clear. */
export type ReportLine = {
  label: string;
  /** small text under the label */
  detail?: string;
  color: string;
  at: number;
} & (
  | { kind: 'stat'; value: string }
  /** the value counts up to `coins` */
  | { kind: 'coins'; coins: number }
  /** green, with a fanfare */
  | { kind: 'unlock'; enhancement?: boolean }
);

/** Omit that keeps a union's variants apart. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** A report line before it's given its time. */
type Line = DistributiveOmit<ReportLine, 'at'>;

/** The results shown between waves. */
export interface WaveReport {
  title: string;
  lines: ReportLine[];
  /** game time the report started and when it gives way to the next wave */
  start: number;
  end: number;
  /** lines already revealed */
  shown: number;
  coinsDone: boolean;
}

export interface WaveResults {
  wave: number;
  kills: number;
  /** points scored in the wave, before the clear bonus */
  points: number;
  bonus: number;
  coins: number;
  /** unlocks this clear brought */
  news: News[];
  /** game time of the clear */
  now: number;
}

export function buildReport(r: WaveResults): WaveReport {
  const lines: Line[] = [
    { kind: 'stat', label: 'Monsters defeated', value: formatNumber(r.kills), color: '#fff' },
    { kind: 'stat', label: 'Points', value: formatNumber(r.points), color: '#fff' },
    { kind: 'stat', label: 'Clear bonus', value: `+${formatNumber(r.bonus)}`, color: '#fde68a' },
    { kind: 'coins', label: 'Dart coins', detail: `${formatNumber(r.points + r.bonus)} points × wave ${r.wave}`, coins: r.coins, color: '#facc15' },
    ...r.news.map((x): Line => ({ kind: 'unlock', label: x.title, detail: x.detail, color: '#86efac', enhancement: x.enhancement })),
  ];
  const timed = lines.map((l, i) => ({ ...l, at: RESULT_FIRST + RESULT_GAP * i }) as ReportLine);
  return {
    title: `Wave ${r.wave} cleared!`,
    lines: timed,
    start: r.now,
    end: r.now + timed[timed.length - 1].at + RESULT_REST,
    shown: 0,
    coinsDone: false,
  };
}

export type ReportEvent =
  | { type: 'line'; line: ReportLine }
  /** the coin counter is counting; `p` goes from 0 to 1 */
  | { type: 'coin'; p: number }
  /** the counter landed (not sent for a +0 line) */
  | { type: 'coinsDone' }
  | { type: 'end' };

/** Advances the report to game time `now` and says what happened since the last step. */
export function stepReport(r: WaveReport, now: number): ReportEvent[] {
  const events: ReportEvent[] = [];
  const t = now - r.start;
  while (r.shown < r.lines.length && t >= r.lines[r.shown].at) events.push({ type: 'line', line: r.lines[r.shown++] });
  const coinLine = r.coinsDone ? undefined : r.lines.find((l) => l.kind === 'coins');
  if (coinLine?.kind === 'coins' && t >= coinLine.at) {
    const p = (t - coinLine.at) / COIN_COUNT_TIME;
    if (!coinLine.coins) r.coinsDone = true; // nothing to count or celebrate
    else if (p >= 1) {
      r.coinsDone = true;
      events.push({ type: 'coinsDone' });
    } else events.push({ type: 'coin', p });
  }
  if (now >= r.end) events.push({ type: 'end' });
  return events;
}

/**
 * 2-player: the host starts the next wave once both players are done with this
 * one: out of the game, or ready (cleared it and finished reading its results).
 * `meReady`/`partnerReady` are the last wave each player is ready after.
 */
export function bothDone(s: { meOver: boolean; meReady: number; partnerOver: boolean; partnerReady: number; wave: number }) {
  if (s.meOver && s.partnerOver) return false; // the game is over for both
  return (s.meOver || s.meReady >= s.wave) && (s.partnerOver || s.partnerReady >= s.wave);
}
