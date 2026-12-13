/**
 * The results shown between waves, one line at a time, and when a 2-player
 * host may start the next wave. Pure logic: Game plays the sounds and applies
 * what each step reports, so this file can be tested without a canvas.
 */
import { PAID_GAMES } from './daily.ts';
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
  /** game time the report started, and when it moves on by itself (null: it waits for Continue) */
  start: number;
  end: number | null;
  /** where the panel ends (world units); the renderer sets it, and the Continue button sits below */
  panelBottom?: number;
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
  /** this game pays coins (false: today's paid games were used up before it) */
  paid: boolean;
  /** unlocks this clear brought */
  news: News[];
  /** game time of the clear */
  now: number;
  /** move on by itself after a short rest (2-player, so nobody waits on a reader); else wait for Continue */
  autoContinue: boolean;
}

/** How the coins came about: the rate they were paid at, or why there are none. */
export function coinDetail(points: number, coins: number, paid: boolean): string {
  if (!paid) return `Only ${PAID_GAMES} games a day pay: more tomorrow`;
  if (!points) return 'Wave reward';
  const rate = Math.round((coins / points) * 10) / 10;
  return `${formatNumber(points)} points × ${rate}`;
}

export function buildReport(r: WaveResults): WaveReport {
  const lines: Line[] = [
    { kind: 'stat', label: 'Monsters defeated', value: formatNumber(r.kills), color: '#fff' },
    { kind: 'stat', label: 'Points', value: formatNumber(r.points), color: '#fff' },
    { kind: 'stat', label: 'Clear bonus', value: `+${formatNumber(r.bonus)}`, color: '#fde68a' },
    { kind: 'coins', label: 'Dart coins', detail: coinDetail(r.points + r.bonus, r.coins, r.paid), coins: r.coins, color: '#facc15' },
    ...r.news.map((x): Line => ({ kind: 'unlock', label: x.title, detail: x.detail, color: '#86efac', enhancement: x.enhancement })),
  ];
  const timed = lines.map((l, i) => ({ ...l, at: RESULT_FIRST + RESULT_GAP * i }) as ReportLine);
  return {
    title: `Wave ${r.wave} cleared!`,
    lines: timed,
    start: r.now,
    end: r.autoContinue ? r.now + timed[timed.length - 1].at + RESULT_REST : null,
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
  if (r.end !== null && now >= r.end) events.push({ type: 'end' });
  return events;
}

/** Every line is up and the coins have landed: time for Continue. */
export const resultsDone = (r: WaveReport) => r.shown === r.lines.length && r.coinsDone;

/**
 * A tap during the results: finish the coin count if it's running, else bring
 * the next line up now. Moves the report's clock rather than its lines, so the
 * lines after keep their 2-second spacing; the next step plays their sounds.
 */
export function skipAhead(r: WaveReport, now: number) {
  // by the report's clock, not by what's been stepped yet: two taps in one frame are two skips
  const t = now - r.start;
  const coin = r.lines.find((l) => l.kind === 'coins');
  const counting = coin?.kind === 'coins' && coin.coins > 0 && t >= coin.at && t < coin.at + COIN_COUNT_TIME;
  const target = counting ? coin.at + COIN_COUNT_TIME : r.lines.find((l) => l.at > t)?.at;
  if (target === undefined || target <= t) return;
  const jump = target - t + 1e-6; // a hair past, so rounding can't leave it just short
  r.start -= jump;
  if (r.end !== null) r.end -= jump;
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
