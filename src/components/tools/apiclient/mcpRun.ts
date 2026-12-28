// `run_collection`: the Runner's sequence (one iteration, in order, following
// `setNextRequest`) for an MCP client, answered as a compact report.

import type { ExecResult } from './engine';
import { describeJump, MAX_STEPS_PER_ITERATION, nextStepIndex } from './runnerFlow';
import type { ApiRequest } from './types';

/** Many clients give up on a call after two minutes, so a run is over before
 *  that and answers with what it has. A client that waits longer asks for it. */
const TIME_LIMIT_MS = 105_000;
/** The bridge waits this long for the next sign of life (CALL_TIMEOUT in
 *  mcp_bridge.rs), which is one finished request. */
const REQUEST_LIMIT_MS = 105_000;

export interface CollectionRunRow {
  id: string;
  name: string;
  method: string;
  url: string;
  status: number;
  ms: number;
  ok: boolean;
  failedTests?: { name: string; error?: string }[];
  error?: string;
}

export interface CollectionRunReport {
  ok: boolean;
  ran: number;
  failed: number;
  results: CollectionRunRow[];
  /** Why the run ended before its last request. */
  stopped?: string;
}

export async function runInOrder(
  requests: ApiRequest[],
  run: (request: ApiRequest, signal: AbortSignal) => Promise<ExecResult>,
  { stopOnFailure = false, timeLimitMs = TIME_LIMIT_MS, signal, onStep }: {
    stopOnFailure?: boolean;
    timeLimitMs?: number;
    /** Ends the run: nobody waits for it any more. */
    signal?: AbortSignal;
    onStep?: (done: number, row: CollectionRunRow) => void;
  } = {},
): Promise<CollectionRunReport> {
  const names = requests.map((r) => r.name);
  const results: CollectionRunRow[] = [];
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), timeLimitMs);
  const giveUp = () => limit.abort();
  signal?.addEventListener('abort', giveUp, { once: true });
  let stopped: string | undefined;
  try {
    let index: number | null = requests.length > 0 ? 0 : null;
    while (index !== null) {
      signal?.throwIfAborted();
      if (limit.signal.aborted) {
        stopped = `The time limit of ${Math.round(timeLimitMs / 1000)} seconds was reached. Run the remaining requests on their own.`;
        break;
      }
      if (results.length >= MAX_STEPS_PER_ITERATION) {
        stopped = `${MAX_STEPS_PER_ITERATION} requests ran; a script may be jumping back forever.`;
        break;
      }
      const request: ApiRequest = requests[index];
      const row: CollectionRunRow = { id: request.id, name: request.name, method: request.method, url: request.url, status: 0, ms: 0, ok: false };
      let next: string | null | undefined;
      try {
        const result = await withLimit(limit.signal, (s) => run(request, s));
        const failedTests = result.tests.filter((t) => !t.passed).map(({ name, error }) => ({ name, ...(error ? { error } : {}) }));
        row.status = result.response?.status ?? 0;
        row.ms = Math.round(result.response?.timeMs ?? 0);
        row.ok = !result.error && row.status >= 200 && row.status < 400 && failedTests.length === 0;
        if (failedTests.length > 0) row.failedTests = failedTests;
        if (result.error) row.error = result.error;
        next = result.nextRequest;
      } catch (e) {
        row.error = e instanceof Error ? e.message : String(e);
      }
      results.push(row);
      onStep?.(results.length, row);
      if (stopOnFailure && !row.ok) {
        stopped = `"${request.name}" failed.`;
        break;
      }
      index = nextStepIndex(index, describeJump(next, names), names);
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', giveUp);
  }
  const failed = results.filter((r) => !r.ok).length;
  return { ok: failed === 0 && !stopped, ran: results.length, failed, results, ...(stopped ? { stopped } : {}) };
}

/** Runs `work` with a signal that also ends it after `REQUEST_LIMIT_MS`. */
async function withLimit<T>(outer: AbortSignal, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const own = new AbortController();
  const end = () => own.abort();
  const timer = setTimeout(end, REQUEST_LIMIT_MS);
  outer.addEventListener('abort', end, { once: true });
  try {
    return await work(own.signal);
  } finally {
    clearTimeout(timer);
    outer.removeEventListener('abort', end);
  }
}
