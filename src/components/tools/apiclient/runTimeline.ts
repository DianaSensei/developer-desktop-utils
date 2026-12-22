// Geometry for the Runner's timeline bar: where along the run's wall-clock each
// request sat. Kept out of the dialog so it can be tested directly and so a
// 100k-request run can be reduced to a bounded number of segments here.

import { formatDuration } from './duration';
import { isOk, recordStart, type RunRecord } from './runnerStats';

export type TimelineState = 'ok' | 'bad' | 'live' | 'wait';

export interface TimelineSeg {
  /** Position and size as a percentage of the run's length. */
  left: number;
  width: number;
  state: TimelineState;
  /** Tooltip; only on segments that stand for a single request. */
  title?: string;
  iter?: number;
}

/** More requests than this are folded into columns instead of one segment each. */
export const TIMELINE_MAX_SEGMENTS = 300;
// A request faster than one pixel-ish slice still has to be visible; a failure
// gets a little more so an instant error is not lost.
const MIN_WIDTH = 0.4;
const MIN_WIDTH_BAD = 0.8;

const clamp = (n: number) => Math.min(100, Math.max(0, n));

export function buildTimeline(
  records: readonly RunRecord[],
  startedAt: number,
  totalMs: number,
  opts: {
    liveSince?: number | null;
    /** A Delay pause still in progress. */
    waitSince?: number | null;
    /** Delay pauses that already finished (wall-clock ms). */
    waits?: readonly { start: number; end: number }[];
    /**
     * Wall-clock "now". The in-flight request or pause is drawn up to here;
     * when `totalMs` is an estimate, everything right of it stays empty.
     * Defaults to the right edge.
     */
    now?: number;
    maxSegments?: number;
  } = {},
): TimelineSeg[] {
  const total = Math.max(totalMs, 1);
  const pos = (t: number) => clamp(((t - startedAt) / total) * 100);
  const max = opts.maxSegments ?? TIMELINE_MAX_SEGMENTS;
  const out: TimelineSeg[] = [];

  const waits = opts.waits ?? [];

  if (records.length <= max) {
    // Pauses first, so requests draw over them.
    for (const w of waits.slice(-max)) {
      const left = pos(w.start);
      out.push({ left, width: Math.max(pos(w.end) - left, MIN_WIDTH), state: 'wait' });
    }
    for (const r of records) {
      const left = pos(recordStart(r));
      const bad = !isOk(r);
      out.push({
        left,
        width: Math.max(pos(r.at) - left, bad ? MIN_WIDTH_BAD : MIN_WIDTH),
        state: bad ? 'bad' : 'ok',
        title: `${r.name} · ${r.error ? 'ERR' : r.status} · ${formatDuration(r.ms)}`,
        iter: r.iter,
      });
    }
  } else {
    // 0 = nothing ran in this slice, 1 = only passing requests, 2 = a failure,
    // 3 = only a Delay pause (a request in the same slice wins).
    const cells = new Uint8Array(max);
    for (const w of waits) {
      const c0 = Math.min(max - 1, Math.floor((pos(w.start) / 100) * max));
      const c1 = Math.min(max - 1, Math.floor((pos(w.end) / 100) * max));
      for (let c = c0; c <= c1; c++) cells[c] = 3;
    }
    for (const r of records) {
      const c0 = Math.min(max - 1, Math.floor((pos(recordStart(r)) / 100) * max));
      const c1 = Math.min(max - 1, Math.floor((pos(r.at) / 100) * max));
      const v = isOk(r) ? 1 : 2;
      for (let c = c0; c <= c1; c++) if (cells[c] === 3 || cells[c] < v) cells[c] = v;
    }
    const w = 100 / max;
    for (let c = 0; c < max; ) {
      if (cells[c] === 0) { c += 1; continue; }
      let e = c;
      while (e + 1 < max && cells[e + 1] === cells[c]) e += 1;
      out.push({ left: c * w, width: (e - c + 1) * w, state: cells[c] === 3 ? 'wait' : cells[c] === 2 ? 'bad' : 'ok' });
      c = e + 1;
    }
  }

  // The request in flight, or the Delay pause, runs up to "now" (the right edge).
  const edge = opts.now != null ? pos(opts.now) : 100;
  if (opts.liveSince != null) {
    const left = pos(opts.liveSince);
    out.push({ left, width: Math.max(edge - left, MIN_WIDTH), state: 'live' });
  } else if (opts.waitSince != null) {
    const left = pos(opts.waitSince);
    out.push({ left, width: Math.max(edge - left, MIN_WIDTH), state: 'wait' });
  }
  return out;
}

/**
 * The request that was running at wall-clock time `t`, or null. `tolMs` widens
 * each request a little (the width of a hairline block), so an instant request
 * is still hittable. Records are in finishing order, so this is a binary search
 * and stays cheap on a 100k-request run.
 */
export function recordAt(records: readonly RunRecord[], t: number, tolMs: number): RunRecord | null {
  let lo = 0;
  let hi = records.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (records[mid].at < t - tolMs) lo = mid + 1; else hi = mid;
  }
  // First record that ends at or after t (give or take the tolerance).
  for (let i = lo; i < records.length && i < lo + 2; i++) {
    const r = records[i];
    if (recordStart(r) - tolMs <= t) return r;
  }
  return null;
}

/** Whether a finished Delay pause covered wall-clock time `t`. Pauses are sorted by start. */
export function waitAt(waits: readonly { start: number; end: number }[], t: number): boolean {
  let lo = 0;
  let hi = waits.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (waits[mid].end < t) lo = mid + 1; else hi = mid;
  }
  return lo < waits.length && waits[lo].start <= t;
}
