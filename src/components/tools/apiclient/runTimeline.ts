// Geometry for the Runner's timeline bar: where along the run's wall-clock each
// request sat. Kept out of the dialog so it can be tested directly and so a
// 100k-request run can be reduced to a bounded number of segments here.

import { formatDuration } from './duration';
import { isOk, type RunRecord } from './runnerStats';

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
// A request faster than one pixel-ish slice still has to be visible.
const MIN_WIDTH = 0.4;

const clamp = (n: number) => Math.min(100, Math.max(0, n));

export function buildTimeline(
  records: readonly RunRecord[],
  startedAt: number,
  totalMs: number,
  opts: { liveSince?: number | null; waitSince?: number | null; maxSegments?: number } = {},
): TimelineSeg[] {
  const total = Math.max(totalMs, 1);
  const pos = (t: number) => clamp(((t - startedAt) / total) * 100);
  const max = opts.maxSegments ?? TIMELINE_MAX_SEGMENTS;
  const out: TimelineSeg[] = [];

  if (records.length <= max) {
    for (const r of records) {
      const left = pos(r.at - r.ms);
      out.push({
        left,
        width: Math.max(pos(r.at) - left, MIN_WIDTH),
        state: isOk(r) ? 'ok' : 'bad',
        title: `${r.name} · ${r.error ? 'ERR' : r.status} · ${formatDuration(r.ms)}`,
        iter: r.iter,
      });
    }
  } else {
    // 0 = nothing ran in this slice, 1 = only passing requests, 2 = a failure.
    const cells = new Uint8Array(max);
    for (const r of records) {
      const c0 = Math.min(max - 1, Math.floor((pos(r.at - r.ms) / 100) * max));
      const c1 = Math.min(max - 1, Math.floor((pos(r.at) / 100) * max));
      const v = isOk(r) ? 1 : 2;
      for (let c = c0; c <= c1; c++) if (cells[c] < v) cells[c] = v;
    }
    const w = 100 / max;
    for (let c = 0; c < max; ) {
      if (cells[c] === 0) { c += 1; continue; }
      let e = c;
      while (e + 1 < max && cells[e + 1] === cells[c]) e += 1;
      out.push({ left: c * w, width: (e - c + 1) * w, state: cells[c] === 2 ? 'bad' : 'ok' });
      c = e + 1;
    }
  }

  // The request in flight, or the Delay pause, runs up to "now" (the right edge).
  if (opts.liveSince != null) {
    const left = pos(opts.liveSince);
    out.push({ left, width: Math.max(100 - left, MIN_WIDTH), state: 'live' });
  } else if (opts.waitSince != null) {
    const left = pos(opts.waitSince);
    out.push({ left, width: Math.max(100 - left, MIN_WIDTH), state: 'wait' });
  }
  return out;
}
