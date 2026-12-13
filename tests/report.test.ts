import { describe, expect, it } from 'vitest';
import { COIN_COUNT_TIME, RESULT_FIRST, RESULT_GAP, RESULT_REST } from '../src/game/constants.ts';
import { bothDone, buildReport, stepReport, type ReportEvent, type WaveResults } from '../src/game/report.ts';

const results = (over: Partial<WaveResults> = {}): WaveResults => ({
  wave: 3,
  kills: 16,
  points: 300,
  bonus: 150,
  coins: 1350,
  news: [],
  now: 100,
  ...over,
});

/** Steps the report frame by frame from its start to `until` seconds in; returns every event with its time. */
function play(r: ReturnType<typeof buildReport>, until: number, dt = 1 / 60) {
  const out: { t: number; e: ReportEvent }[] = [];
  for (let t = 0; t <= until + 1e-9; t += dt) for (const e of stepReport(r, r.start + t)) out.push({ t, e });
  return out;
}

describe('wave results', () => {
  it('lists kills, points, bonus and coins, then each unlock', () => {
    const r = buildReport(results({ news: [{ title: 'Ranger unlocked!', detail: 'Pick it on the menu' }] }));
    expect(r.title).toBe('Wave 3 cleared!');
    expect(r.lines.map((l) => [l.kind, l.label, l.kind === 'stat' ? l.value : l.kind === 'coins' ? l.coins : undefined])).toEqual([
      ['stat', 'Monsters defeated', '16'],
      ['stat', 'Points', '300'],
      ['stat', 'Clear bonus', '+150'],
      ['coins', 'Dart coins', 1350],
      ['unlock', 'Ranger unlocked!', undefined],
    ]);
    expect(r.lines[3].detail).toBe('450 points × wave 3');
  });

  it('shows one line every 2 seconds, rests, then ends once', () => {
    const r = buildReport(results());
    const events = play(r, 20);
    const lineTimes = events.filter((x) => x.e.type === 'line').map((x) => x.t);
    expect(lineTimes).toHaveLength(4);
    lineTimes.forEach((t, i) => expect(t).toBeCloseTo(RESULT_FIRST + RESULT_GAP * i, 1));
    const ends = events.filter((x) => x.e.type === 'end');
    expect(ends.length).toBeGreaterThan(0);
    expect(ends[0].t).toBeCloseTo(RESULT_FIRST + RESULT_GAP * 3 + RESULT_REST, 1);
  });

  it('counts the coins up, then lands once', () => {
    const r = buildReport(results());
    const events = play(r, 12);
    const coin = events.filter((x) => x.e.type === 'coin').map((x) => (x.e as { p: number }).p);
    expect(coin.length).toBeGreaterThan(10);
    expect(coin).toEqual([...coin].sort((a, b) => a - b)); // rising
    const done = events.filter((x) => x.e.type === 'coinsDone');
    expect(done).toHaveLength(1);
    expect(done[0].t).toBeCloseTo(r.lines[3].at + COIN_COUNT_TIME, 1);
  });

  it('a wave that earned no coins gets no counter and no chime', () => {
    const events = play(buildReport(results({ points: 0, bonus: 150, coins: 0 })), 12);
    expect(events.some((x) => x.e.type === 'coin' || x.e.type === 'coinsDone')).toBe(false);
  });

  it('marks the enhancement line, so it takes effect when it shows', () => {
    const r = buildReport(results({ wave: 8, news: [{ title: 'Abilities upgraded!', detail: '…', enhancement: true }] }));
    const at = play(r, 20).find((x) => x.e.type === 'line' && x.e.line.kind === 'unlock' && x.e.line.enhancement);
    expect(at?.t).toBeCloseTo(RESULT_FIRST + RESULT_GAP * 4, 1);
  });
});

describe('2-player: when the host starts the next wave', () => {
  const s = { meOver: false, meReady: 2, partnerOver: false, partnerReady: 2, wave: 3 };

  it("waits while either player is still on the wave or reading its results", () => {
    // the host cleared wave 3 but is still in its results: meReady stays 2 until they end
    expect(bothDone({ ...s, partnerReady: 3 })).toBe(false);
    expect(bothDone({ ...s, meReady: 3 })).toBe(false);
    expect(bothDone({ ...s, meReady: 3, partnerReady: 3 })).toBe(true);
  });

  it('does not wait for a player who is out, but stops when both are', () => {
    expect(bothDone({ ...s, meReady: 3, partnerOver: true })).toBe(true);
    expect(bothDone({ ...s, meOver: true, partnerReady: 3 })).toBe(true);
    expect(bothDone({ ...s, meOver: true, partnerOver: true })).toBe(false);
  });
});
