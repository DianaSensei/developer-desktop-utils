import { describe, expect, it } from 'vitest';
import { buildTimeline, recordAt, waitAt } from './runTimeline';
import type { RunRecord } from './runnerStats';

const rec = (over: Partial<RunRecord>): RunRecord => ({
  key: 'k', iter: 0, step: 0, requestId: 'r', name: 'Login', method: 'GET', url: 'u',
  status: 200, statusText: 'OK', ms: 100, sizeBytes: 0, at: 1100, passed: 0, total: 0, tests: [], logs: [],
  ...over,
});

describe('buildTimeline', () => {
  it('places a request by where its response time sat in the run', () => {
    // Run 1000..2000 (1 s). A 100 ms request that ended at 1300 started at 1200.
    const [seg] = buildTimeline([rec({ at: 1300, ms: 100 })], 1000, 1000);
    expect(seg.left).toBeCloseTo(20);
    expect(seg.width).toBeCloseTo(10);
    expect(seg.state).toBe('ok');
    expect(seg.title).toBe('Login · 200 · 100 ms');
  });

  it('leaves the Delay gap empty between requests and marks failures', () => {
    const segs = buildTimeline(
      [rec({ at: 1100, ms: 100 }), rec({ at: 1700, ms: 100, status: 500 })], 1000, 1000);
    expect(segs).toHaveLength(2);
    expect(segs[0].left + segs[0].width).toBeLessThan(segs[1].left);
    expect(segs[1].state).toBe('bad');
  });

  it('spans a request from when the Runner began it, scripts included, not just the network time', () => {
    // Run 1000..1700. The request began at 1005, its scripts took 90 ms and the
    // HTTP call 600 ms, so it finished at 1695. With `at - ms` the block would
    // start at 1095 and leave a gap at the left of a one-request run.
    const [seg] = buildTimeline([rec({ startedAt: 1005, at: 1695, ms: 600 })], 1000, 700);
    expect(seg.left).toBeCloseTo((5 / 700) * 100);
    expect(seg.left + seg.width).toBeCloseTo((695 / 700) * 100);
    // The tooltip still reports the response time.
    expect(seg.title).toBe('Login · 200 · 600 ms');
  });

  it('a single finished request fills the bar edge to edge', () => {
    const [seg] = buildTimeline([rec({ startedAt: 1000, at: 1607, ms: 600 })], 1000, 607);
    expect(seg.left).toBeCloseTo(0);
    expect(seg.width).toBeCloseTo(100);
  });

  it('falls back to at - ms for records without a start time', () => {
    const [seg] = buildTimeline([rec({ at: 1300, ms: 100 })], 1000, 1000);
    expect(seg.left).toBeCloseTo(20);
  });

  it('lines up blocks for several requests by their real start, leaving only Delay gaps', () => {
    const segs = buildTimeline([
      rec({ startedAt: 1000, at: 1200, ms: 150 }),
      rec({ startedAt: 1200, at: 1500, ms: 250 }),
      rec({ startedAt: 1700, at: 2000, ms: 280 }),
    ], 1000, 1000, { waits: [{ start: 1500, end: 1700 }] });
    const req = segs.filter((s) => s.state === 'ok');
    expect(req.map((s) => s.left)).toEqual([0, 20, 70].map((n) => expect.closeTo(n)));
    expect(req[0].left + req[0].width).toBeCloseTo(req[1].left);
    expect(req[2].left + req[2].width).toBeCloseTo(100);
  });

  it('keeps an instant request visible', () => {
    const [seg] = buildTimeline([rec({ at: 1500, ms: 0 })], 1000, 1000);
    expect(seg.width).toBeGreaterThan(0);
  });

  it('adds a live segment from when the in-flight request started to now', () => {
    const segs = buildTimeline([], 1000, 1000, { liveSince: 1750 });
    expect(segs).toEqual([{ left: 75, width: 25, state: 'live' }]);
  });

  it('shows the Delay pause as its own segment', () => {
    const segs = buildTimeline([], 1000, 1000, { waitSince: 1500 });
    expect(segs[0]).toMatchObject({ state: 'wait', left: 50 });
  });

  it('folds a huge run into a bounded number of segments, failures winning', () => {
    const records = Array.from({ length: 5000 }, (_, i) =>
      rec({ at: 1000 + (i + 1) * 2, ms: 1, status: i === 2500 ? 500 : 200 }));
    const segs = buildTimeline(records, 1000, 10_000, { maxSegments: 100 });
    expect(segs.length).toBeLessThanOrEqual(100);
    expect(segs.some((s) => s.state === 'bad')).toBe(true);
    expect(segs.every((s) => s.title === undefined)).toBe(true);
  });

  it('draws finished Delay pauses as wait segments, under the requests', () => {
    const segs = buildTimeline(
      [rec({ at: 1100, ms: 100 }), rec({ at: 1700, ms: 100 })], 1000, 1000,
      { waits: [{ start: 1100, end: 1600 }] });
    const wait = segs.find((s) => s.state === 'wait')!;
    expect(wait.left).toBeCloseTo(10);
    expect(wait.width).toBeCloseTo(50);
    // Pauses come first in the list so the request blocks paint on top.
    expect(segs[0].state).toBe('wait');
  });

  it('gives an instant failure a wider block than an instant success', () => {
    const [ok] = buildTimeline([rec({ at: 1500, ms: 0 })], 1000, 1000);
    const [bad] = buildTimeline([rec({ at: 1500, ms: 0, status: 0, error: 'x' })], 1000, 1000);
    expect(bad.width).toBeGreaterThan(ok.width);
  });

  it('keeps pauses when folding, but a request in the same slice wins', () => {
    // Requests fill the first half of the run; one pause sits in the quiet second half
    // and another overlaps the requests, where the requests must win.
    const records = Array.from({ length: 400 }, (_, i) => rec({ at: 1000 + (i + 1) * 10, ms: 5 }));
    const segs = buildTimeline(records, 1000, 8000, { maxSegments: 100, waits: [{ start: 6000, end: 7500 }, { start: 1000, end: 5000 }] });
    const waits = segs.filter((s) => s.state === 'wait');
    expect(waits).toHaveLength(1);
    expect(waits[0].left).toBeGreaterThan(50);
  });

  it('stops the in-flight block at "now" so the rest of an estimated run stays empty', () => {
    // 4 s estimated run, 1 s elapsed: the live request started at 0.5 s.
    const [live] = buildTimeline([], 1000, 4000, { liveSince: 1500, now: 2000 });
    expect(live.left).toBeCloseTo(12.5);
    expect(live.left + live.width).toBeCloseTo(25);
  });

  it('never draws a request that has not finished', () => {
    // Only finished records are passed in; nothing is pre-filled for the ones still to come.
    expect(buildTimeline([], 1000, 4000)).toEqual([]);
  });
});

describe('recordAt', () => {
  const recs = [
    rec({ key: 'a', at: 1100, ms: 100 }),   // 1000..1100
    rec({ key: 'b', at: 1700, ms: 200 }),   // 1500..1700
    rec({ key: 'c', at: 2300, ms: 100 }),   // 2200..2300
  ];

  it('finds the request running at a moment', () => {
    expect(recordAt(recs, 1050, 0)?.key).toBe('a');
    expect(recordAt(recs, 1600, 0)?.key).toBe('b');
    expect(recordAt(recs, 2250, 0)?.key).toBe('c');
  });

  it('counts the scripts before the HTTP call as part of the request', () => {
    // Began at 1000, network 100 ms, finished 1500: hovering 1200 is still this request.
    const r = [rec({ key: 'x', startedAt: 1000, at: 1500, ms: 100 })];
    expect(recordAt(r, 1200, 0)?.key).toBe('x');
  });

  it('returns nothing for a gap between requests', () => {
    expect(recordAt(recs, 1300, 0)).toBeNull();
    expect(recordAt(recs, 5000, 0)).toBeNull();
  });

  it('lets a small tolerance catch an instant request', () => {
    const instant = [rec({ key: 'x', at: 1500, ms: 0 })];
    expect(recordAt(instant, 1502, 0)).toBeNull();
    expect(recordAt(instant, 1502, 5)?.key).toBe('x');
  });
});

describe('waitAt', () => {
  const waits = [{ start: 1100, end: 1500 }, { start: 1700, end: 2200 }];
  it('is true only inside a pause', () => {
    expect(waitAt(waits, 1300)).toBe(true);
    expect(waitAt(waits, 2000)).toBe(true);
    expect(waitAt(waits, 1600)).toBe(false);
    expect(waitAt(waits, 900)).toBe(false);
    expect(waitAt(waits, 3000)).toBe(false);
  });
});
