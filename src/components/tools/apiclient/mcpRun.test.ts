import { describe, expect, it, vi } from 'vitest';
import { runInOrder } from './mcpRun';
import { newRequest } from './types';
import type { ExecResult } from './engine';

const requests = ['Login', 'List', 'Logout'].map((name) => newRequest({ name, method: 'GET', url: `/${name}` }));
const answer = (over: Partial<ExecResult> & { status?: number } = {}) =>
  ({ response: { status: over.status ?? 200, timeMs: 3.6 }, tests: [], logs: [], error: null, ...over }) as unknown as ExecResult;

describe('run_collection', () => {
  it('runs in order and reports one short row per request', async () => {
    const report = await runInOrder(requests, async () => answer());
    expect(report).toMatchObject({ ok: true, ran: 3, failed: 0 });
    expect(report.results[0]).toEqual({ id: requests[0].id, name: 'Login', method: 'GET', url: '/Login', status: 200, ms: 4, ok: true });
  });

  it('counts failed tests, error statuses and thrown errors, and goes on', async () => {
    const run = vi.fn()
      .mockResolvedValueOnce(answer({ tests: [{ name: 'has token', passed: false, error: 'missing' }, { name: 'ok', passed: true }] }))
      .mockResolvedValueOnce(answer({ status: 500 }))
      .mockRejectedValueOnce(new Error('refused'));
    const report = await runInOrder(requests, run);
    expect(report).toMatchObject({ ok: false, ran: 3, failed: 3 });
    expect(report.results[0].failedTests).toEqual([{ name: 'has token', error: 'missing' }]);
    expect(report.results[2].error).toBe('refused');
  });

  it('can stop at the first failure, and follows setNextRequest', async () => {
    const stopped = await runInOrder(requests, async () => answer({ status: 404 }), { stopOnFailure: true });
    expect(stopped).toMatchObject({ ran: 1, stopped: '"Login" failed.' });
    const jumped = await runInOrder(requests, async (r) => answer(r.name === 'Login' ? { nextRequest: 'Logout' } : {}));
    expect(jumped.results.map((r) => r.name)).toEqual(['Login', 'Logout']);
  });

  it('reports each step, and ends when the client gave up', async () => {
    const steps: string[] = [];
    await runInOrder(requests, async () => answer(), { onStep: (done, row) => steps.push(`${done} ${row.name}`) });
    expect(steps).toEqual(['1 Login', '2 List', '3 Logout']);

    const client = new AbortController();
    const run = vi.fn(async () => { client.abort(); return answer(); });
    await expect(runInOrder(requests, run, { signal: client.signal })).rejects.toThrow();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('answers with what it has when time runs out', async () => {
    const report = await runInOrder(
      requests,
      (_r, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('cancelled')))),
      { timeLimitMs: 10 },
    );
    expect(report).toMatchObject({ ok: false, ran: 1 });
    expect(report.stopped).toContain('time limit');
  });
});
