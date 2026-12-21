// How the API Client writes a length of time. One place, so the status bar,
// Timeline, History and Runner never disagree about what "1234 ms" looks like.
//
//   under 1 s     123 ms
//   under 10 s    1.24 s      (two decimals: this is where people compare)
//   under 1 min   12.3 s
//   under 1 h     2m 05s      (seconds padded so a ticking clock does not jump)
//   1 h or more   1h 02m
//
// Numbers follow the app language (1.24 s / 1,24 s). Values are rounded once,
// to the precision shown, and then split into units, so a carry never prints
// as "1m 60s".


const num = (n: number, digits: number): string =>
  n.toLocaleString('en', { minimumFractionDigits: digits, maximumFractionDigits: digits });

const pad = (n: number): string => String(n).padStart(2, '0');

/** `ms` may be fractional or negative (a clock reading); both are tidied. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms)) return '—';
  const v = Math.max(0, ms);
  if (v < 999.5) return `${Math.round(v)} ms`;
  if (v < 9995) return `${num(v / 1000, 2)} s`;
  if (v < 59_950) return `${num(v / 1000, 1)} s`;
  const totalSeconds = Math.round(v / 1000);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return h > 0 ? `${h}h ${pad(m)}m` : `${m}m ${pad(s)}s`;
}

/**
 * Speed of a run: "3.2 iter/s" while it is at least one a second, otherwise
 * the inverse ("4.5 s/iter"), which is what a slow run is actually read in.
 */
export function formatRate(iterations: number, elapsedMs: number, perIteration: (n: string) => string, perSecond: (n: string) => string): string {
  const perSec = iterations / (elapsedMs / 1000);
  return perSec >= 1 ? perSecond(num(perSec, 1)) : perIteration(formatDuration(elapsedMs / iterations));
}

/**
 * Pace of a run, measured over whole iteration cycles only.
 *
 * `cycles` iterations have fully finished (delay included) when the current one
 * started, `cycleMs` after the run began. Using elapsed time up to "now" instead
 * would count the half-done iteration in the time but not in the count, so the
 * rate read low and the ETA high by up to one iteration.
 *
 * `etaMs` is the time left for the in-flight iteration plus the untouched ones,
 * never negative. `null` until one cycle has completed.
 */
export function runPace(cycles: number, cycleMs: number, elapsedMs: number, totalIterations: number): { perIterMs: number; etaMs: number } | null {
  if (cycles <= 0 || cycleMs <= 0) return null;
  const perIterMs = cycleMs / cycles;
  const etaMs = Math.max(0, (totalIterations - cycles) * perIterMs - Math.max(0, elapsedMs - cycleMs));
  return { perIterMs, etaMs };
}

/**
 * A min–max span without repeating the unit: "157–407 ms", "1.20–3.40 s".
 * When the two ends land in different units (480 ms–1.20 s) both keep theirs.
 */
export function formatDurationRange(minMs: number, maxMs: number): string {
  const a = formatDuration(minMs);
  const b = formatDuration(maxMs);
  const unit = (x: string) => x.replace(/^[\d.,]+/, '');
  const ua = unit(a);
  return ua && ua === unit(b) && /^[\d.,]+\s/.test(a) ? `${a.slice(0, a.length - ua.length).trimEnd()}–${b}` : `${a}–${b}`;
}
