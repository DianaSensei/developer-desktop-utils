import { describe, expect, it } from 'vitest';
import { formatDuration, formatDurationRange, formatRate, runPace } from './duration';

describe('formatDuration', () => {
  it.each([
    [0, '0 ms'],
    [7, '7 ms'],
    [412.857142, '413 ms'],
    [999, '999 ms'],
    [1000, '1.00 s'],
    [1234, '1.23 s'],
    [9994, '9.99 s'],
    [9995, '10.0 s'],
    [12_345, '12.3 s'],
    [59_949, '59.9 s'],
    [60_000, '1m 00s'],
    [125_000, '2m 05s'],
    [3_599_000, '59m 59s'],
    [3_600_000, '1h 00m'],
    [3_725_000, '1h 02m'],
  ])('%d ms → %s', (ms, text) => {
    expect(formatDuration(ms)).toBe(text);
  });

  it('rounds up into the next unit instead of printing 1000 ms or 60 s', () => {
    expect(formatDuration(999.6)).toBe('1.00 s');
    expect(formatDuration(59_960)).toBe('1m 00s');
    expect(formatDuration(119_600)).toBe('2m 00s');
    expect(formatDuration(3_599_600)).toBe('1h 00m');
  });

  it('never prints a fraction of a millisecond', () => {
    for (const ms of [0.4, 1.5, 33.333333, 412.857142, 998.4]) expect(formatDuration(ms)).toMatch(/^\d+ ms$/);
  });

  it('tidies a clock that ran backwards, and a missing value', () => {
    expect(formatDuration(-5)).toBe('0 ms');
    expect(formatDuration(Number.NaN)).toBe('—');
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe('—');
  });

  it('keeps the same width while a seconds clock ticks past ten', () => {
    expect(formatDuration(65_000)).toHaveLength(formatDuration(125_000).length);
  });
});

describe('formatRate', () => {
  const perIter = (n: string) => `${n}/iter`;
  const perSec = (n: string) => `${n} iter/s`;
  it('states a fast run per second', () => {
    expect(formatRate(30, 10_000, perIter, perSec)).toBe('3.0 iter/s');
  });
  it('states a slow run as the time one iteration takes', () => {
    expect(formatRate(2, 9_000, perIter, perSec)).toBe('4.50 s/iter'.replace(' s/iter', ' s') + '/iter');
  });
});

describe('runPace', () => {
  it('measures over whole cycles, not the half-done one', () => {
    // 1 s per iteration; 3 cycles done at t=3 s, now t=3.5 s of 10.
    const p = runPace(3, 3000, 3500, 10)!;
    expect(p.perIterMs).toBe(1000);
    expect(p.etaMs).toBe(6500); // 7 left * 1 s, minus the 0.5 s already into the current one
  });

  it('never goes negative when the current iteration overruns the pace', () => {
    expect(runPace(1, 1000, 9000, 2)!.etaMs).toBe(0);
  });

  it('has no pace before one cycle has completed', () => {
    expect(runPace(0, 0, 800, 10)).toBeNull();
    expect(runPace(2, 0, 800, 10)).toBeNull();
  });
});

describe('formatDurationRange', () => {
  it('shares the unit when both ends have the same one', () => {
    expect(formatDurationRange(157, 407)).toBe('157–407 ms');
    expect(formatDurationRange(1200, 3400)).toBe('1.20–3.40 s');
  });
  it('keeps both units when they differ', () => {
    expect(formatDurationRange(480, 1200)).toBe('480 ms–1.20 s');
  });
  it('collapses to one reading rather than "5 ms–5 ms"-style noise only when equal', () => {
    expect(formatDurationRange(5, 5)).toBe('5–5 ms');
  });
});
