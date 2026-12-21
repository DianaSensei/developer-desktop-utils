import { describe, expect, it } from 'vitest';
import { buildTimeline } from './runTimeline';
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
});
