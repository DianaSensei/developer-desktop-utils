// End-to-end-ish coverage of the Runner dialog's run loop. The aggregation
// itself is unit-tested in runnerStats.test.ts; what this covers is the part
// that only exists inside the React tree — records living in refs with a
// throttled flush (so a 100k-iteration run doesn't re-render per request),
// which is exactly the plumbing where a result can be counted but never
// reach the screen.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { RunnerDialog } from './RunnerDialog';
import { newRequest } from './types';
import { pickDataFile, saveStreamedTextFile } from '@/lib/fileio';
import type { ExecResult } from './engine';
import type { ApiRequest, TestResult, VarMap } from './types';

// The file pickers touch the Tauri dialog/fs plugins (or an <input type=file>
// the test can't drive), so the data-file and export paths are exercised
// through mocked I/O — everything between the picker and the written text is
// the real code.
vi.mock('@/lib/fileio', () => ({
  pickDataFile: vi.fn(),
  saveStreamedTextFile: vi.fn(async () => true),
  saveTextFile: vi.fn(async () => {}),
  saveJsonFile: vi.fn(async () => {}),
}));

/** The text a streamed export would have written, joined from its chunks.
 *  The first argument is the plugin SDK, so name and chunks are args 2 and 3. */
function writtenExport(call = 0): { name: string; text: string } {
  const [, name, chunks] = vi.mocked(saveStreamedTextFile).mock.calls[call];
  return { name, text: [...chunks].join('') };
}

function execOk(status: number, ms = 10, tests: TestResult[] = []): ExecResult {
  return {
    response: {
      status,
      statusText: status === 200 ? 'OK' : 'Server Error',
      ok: status < 400,
      headers: [],
      body: '{}',
      contentType: 'application/json',
      timeMs: ms,
      sizeBytes: 100,
      url: 'https://api.test/x',
    },
    tests,
    logs: [],
    error: null,
    collectionVars: {}, collectionVarsChanged: false,
    collectionEnvVars: {}, collectionEnvChanged: false,
    globalEnvVars: {}, globalEnvChanged: false,
  };
}

function execError(message: string): ExecResult {
  return {
    response: null,
    tests: [],
    logs: [],
    error: message,
    collectionVars: {}, collectionVarsChanged: false,
    collectionEnvVars: {}, collectionEnvChanged: false,
    globalEnvVars: {}, globalEnvChanged: false,
  };
}

const login = newRequest({ id: 'r1', name: 'Login', method: 'POST', url: 'https://api.test/login' });
const getUser = newRequest({ id: 'r2', name: 'Get user', method: 'GET', url: 'https://api.test/user/{{userId}}' });

function setup(
  runRequest: (req: ApiRequest, dataVars?: VarMap) => Promise<ExecResult>,
  requests = [login, getUser],
) {
  return render(
    <RunnerDialog
      title="My collection"
      requests={requests}
      runRequest={(req, dataVars) => runRequest(req, dataVars)}
      environments={[]}
      defaultEnvId={null}
      open
      onClose={() => {}}
    />,
  );
}

beforeEach(() => {
  vi.mocked(pickDataFile).mockReset();
  vi.mocked(saveStreamedTextFile).mockClear();
});

const clickRun = () => fireEvent.click(screen.getByRole('button', { name: /Run \d+ request/ }));

// Passed / Failed share one tile: "2 / 0".
const passFail = () => {
  const [passed, failed] = statValue('Passed / Failed').split('/').map((x) => x.trim());
  return { passed, failed };
};
// Figures in the summary line (Run time, Waiting, Data) sit beside their label.
const inlineValue = (label: string) =>
  screen.getByText(label).parentElement?.textContent?.replace(label, '').trim() ?? '';

// The dashboard tile for a label, e.g. Requests / Passed / Failed.
const statValue = (label: string) => {
  const tile = screen.getByText(label).closest('div');
  return tile?.textContent?.replace(label, '').trim() ?? '';
};

describe('RunnerDialog run loop', () => {
  it('runs every selected request and surfaces the results', async () => {
    const runRequest = vi.fn(async () => execOk(200));
    setup(runRequest);

    clickRun();

    await waitFor(() => expect(runRequest).toHaveBeenCalledTimes(2));
    // The throttled flush must actually publish — this is the assertion that
    // fails if records stay stranded in their ref.
    await waitFor(() => expect(statValue('Requests')).toBe('2'));
    expect(passFail().passed).toBe('2');
    expect(passFail().failed).toBe('0');
  });

  it('tracks the response code of each request', async () => {
    const runRequest = vi.fn(async (req: ApiRequest) => (req.name === 'Login' ? execOk(200) : execOk(500)));
    setup(runRequest);

    clickRun();

    await waitFor(() => expect(passFail().failed).toBe('1'));
    // Run-wide status breakdown.
    expect(screen.getByRole('button', { name: /^200\s*×1$/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^500\s*×1$/ })).toBeTruthy();
  });

  it('buckets a request that never responded under "error", not 0', async () => {
    const runRequest = vi.fn(async (req: ApiRequest) => (
      req.name === 'Login' ? execOk(200) : execError('ECONNREFUSED')
    ));
    setup(runRequest);

    clickRun();

    await waitFor(() => expect(passFail().failed).toBe('1'));
    expect(screen.getByRole('button', { name: /^error\s*×1$/ })).toBeTruthy();
  });

  it('rolls response codes up per request across iterations', async () => {
    // Get user alternates 200 / 500 across the two iterations.
    let getUserCalls = 0;
    const runRequest = vi.fn(async (req: ApiRequest) => {
      if (req.name === 'Login') return execOk(200, 20);
      getUserCalls += 1;
      return execOk(getUserCalls === 1 ? 500 : 200, 40);
    });
    setup(runRequest);

    fireEvent.change(screen.getByRole('textbox', { name: /Iterations/i }), { target: { value: '2' } });
    clickRun();

    await waitFor(() => expect(statValue('Requests')).toBe('4'));

    fireEvent.click(screen.getByRole('tab', { name: 'By request' }));

    // Scoped to the rollup table: the sequence pane stays mounted (hidden) so
    // switching views keeps its scroll position, and it names requests too.
    const table = within(screen.getByRole('table'));
    const loginRow = table.getByText('Login').closest('tr')!;
    expect(within(loginRow).getByRole('button', { name: /^200\s*×2$/ })).toBeTruthy();

    const userRow = table.getByText('Get user').closest('tr')!;
    expect(within(userRow).getByRole('button', { name: /^200\s*×1$/ })).toBeTruthy();
    expect(within(userRow).getByRole('button', { name: /^500\s*×1$/ })).toBeTruthy();
  });

  it('lists every request of an iteration, not just the first one', async () => {
    // The second request finishes after a results flush has already published
    // the first, which is when the list used to freeze on one row.
    const runRequest = vi.fn(async (req: ApiRequest) => {
      if (req.name === 'Get user') await new Promise((r) => setTimeout(r, 300));
      return execOk(200);
    });
    setup(runRequest);
    clickRun();
    await waitFor(() => expect(statValue('Requests')).toBe('2'), { timeout: 3000 });
    // Both requests of the single iteration are on screen (Login, Get user).
    expect(screen.getAllByText('Login').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Get user').length).toBeGreaterThan(0);
  });

  it('draws one timeline block per request, in order of failure state', async () => {
    let n = 0;
    setup(vi.fn(async () => execOk(++n === 2 ? 500 : 200, 30)));
    clickRun();
    await waitFor(() => expect(statValue('Requests')).toBe('2'));

    const timeline = screen.getByRole('img', { name: /Run timeline: 2 requests/ });
    const blocks = [...timeline.querySelectorAll('[data-seg]')].map((e) => e.getAttribute('data-seg'));
    expect(blocks).toEqual(['ok', 'bad']);
  });

  it('timeline: hover names the request running at that moment, click narrows the list to it', async () => {
    const runRequest = vi.fn(async () => { await new Promise((r) => setTimeout(r, 150)); return execOk(200, 150); });
    setup(runRequest);
    clickRun();
    await waitFor(() => expect(statValue('Requests')).toBe('2'), { timeout: 3000 });

    const bar = screen.getByRole('img', { name: /Run timeline/ });
    bar.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 16, width: 1000, height: 16, x: 0, y: 0, toJSON: () => ({}) });
    const at = (x: number) => fireEvent(bar, new MouseEvent('pointermove', { clientX: x, bubbles: true }));

    at(250); // first half of the run: Login
    expect(within(screen.getByRole('tooltip')).getByText(/POST Login/)).toBeTruthy();
    at(750); // second half: Get user
    expect(within(screen.getByRole('tooltip')).getByText(/GET Get user/)).toBeTruthy();

    fireEvent.click(bar);
    const chip = screen.getByRole('button', { name: /Get user · #1/ });
    expect(screen.queryByText('Login')).toBeNull();

    fireEvent.click(chip);
    expect(screen.getAllByText('Login').length).toBeGreaterThan(0);
  });

  it('"All" lists every execution across iterations in order, and filters', async () => {
    let n = 0;
    const runRequest = vi.fn(async () => execOk(++n === 3 ? 500 : 200));
    setup(runRequest);
    fireEvent.change(screen.getByRole('textbox', { name: /Iterations/i }), { target: { value: '2' } });
    clickRun();
    await waitFor(() => expect(statValue('Requests')).toBe('4'));

    fireEvent.click(screen.getByRole('tab', { name: 'All' }));

    // 2 iterations x 2 requests, labelled with their iteration, in run order.
    const labels = screen.getAllByText(/^#\d+$/);
    expect(labels.map((l) => l.textContent)).toEqual(['#1', '#1', '#2', '#2']);

    fireEvent.click(screen.getByRole('button', { name: 'failed' }));
    expect(screen.getAllByText(/^#\d+$/).map((l) => l.textContent)).toEqual(['#2']);
    expect(screen.getByText('1 of 4')).toBeTruthy();
  });

  it('jumps to the iteration a status code came from', async () => {
    // Only the second iteration's Get user fails, so the jump has to land on
    // iteration 2 rather than wherever the view happens to be.
    let getUserCalls = 0;
    const runRequest = vi.fn(async (req: ApiRequest) => {
      if (req.name === 'Login') return execOk(200);
      getUserCalls += 1;
      return execOk(getUserCalls === 2 ? 500 : 200);
    });
    setup(runRequest);

    fireEvent.change(screen.getByRole('textbox', { name: /Iterations/i }), { target: { value: '2' } });
    clickRun();
    await waitFor(() => expect(statValue('Requests')).toBe('4'));

    // Pin the view to iteration 1, then jump via the 500 chip.
    fireEvent.click(screen.getByRole('button', { name: /Iteration 1/ }));
    fireEvent.click(screen.getByRole('button', { name: /^500\s*×1$/ }));

    await waitFor(() => {
      const failing = screen.getAllByTitle('500 Server Error');
      expect(failing.length).toBeGreaterThan(0);
    });
  });

  it('stops the run when "Stop run if an error occurs" is on', async () => {
    const runRequest = vi.fn(async () => execOk(500));
    setup(runRequest);

    fireEvent.click(screen.getByRole('switch', { name: 'Stop run if an error occurs' }));
    clickRun();

    await waitFor(() => expect(statValue('Requests')).toBe('1'));
    expect(runRequest).toHaveBeenCalledTimes(1);
  });

  it('keeps counting correctly across many iterations (the throttled-flush path)', async () => {
    const runRequest = vi.fn(async () => execOk(200));
    setup(runRequest, [login]);

    fireEvent.change(screen.getByRole('textbox', { name: /Iterations/i }), { target: { value: '250' } });
    clickRun();

    await waitFor(() => expect(statValue('Requests')).toBe('250'), { timeout: 10_000 });
    expect(passFail().passed).toBe('250');
    expect(runRequest).toHaveBeenCalledTimes(250);
    expect(screen.getByRole('button', { name: /^200\s*×250$/ })).toBeTruthy();
  });

  it('counts a 2xx with a failing assertion as a failure', async () => {
    const runRequest = vi.fn(async () => execOk(200, 10, [
      { name: 'status is 200', passed: true },
      { name: 'body has id', passed: false, error: 'missing id' },
    ]));
    setup(runRequest, [login]);

    clickRun();

    await waitFor(() => expect(statValue('Requests')).toBe('1'));
    expect(passFail().passed).toBe('0');
    expect(passFail().failed).toBe('1');
    // Two scripted assertions plus the built-in HTTP check, which passed.
    expect(statValue('Assertions')).toBe('2/3');
    // HTTP itself was fine — that is the point of counting it separately.
    expect(statValue('HTTP 2xx')).toContain('1/1');
  });
});

// "Most of the time a 200 is all I need, and writing that test into every
// request is too much hassle" — so the Runner asserts it by default.
describe('RunnerDialog delay', () => {
  const setField = (id: string, value: string) =>
    fireEvent.change(document.getElementById(id) as HTMLInputElement, { target: { value } });

  it('waits between requests and between iterations, not after the last one', async () => {
    const calls: number[] = [];
    const runRequest = vi.fn(async () => { calls.push(Date.now()); return execOk(200); });
    setup(runRequest);
    setField('runner-delay', '80');
    setField('runner-iterations', '2');
    clickRun();

    await waitFor(() => expect(runRequest).toHaveBeenCalledTimes(4), { timeout: 3000 });
    // 4 calls => 3 gaps (req1->req2, iter1->iter2, req1->req2).
    for (let i = 1; i < calls.length; i++) expect(calls[i] - calls[i - 1]).toBeGreaterThanOrEqual(70);
  });

  it('treats a negative or invalid delay as no delay', async () => {
    const runRequest = vi.fn(async () => execOk(200));
    setup(runRequest);
    setField('runner-delay', '-500');
    const t0 = Date.now();
    clickRun();
    await waitFor(() => expect(runRequest).toHaveBeenCalledTimes(2));
    expect(Date.now() - t0).toBeLessThan(400);
  });

  it('shows "waiting" during the pause, not the finished request as still running', async () => {
    const runRequest = vi.fn(async () => execOk(200));
    setup(runRequest);
    setField('runner-delay', '600');
    clickRun();

    await screen.findByText(/Waiting .* before the next request/);
    // The first request is done: it appears once (its result row), with no
    // second "in flight" row for it.
    expect(runRequest).toHaveBeenCalledTimes(1);
    // Results publish on a short throttle, so wait for the row (still inside the pause).
    await waitFor(() => expect(screen.getAllByText('Login')).toHaveLength(1));
    expect(screen.getByText(/Waiting .* before the next request/)).toBeTruthy();

    // Once the pause is over the second request runs and the pause row goes.
    await waitFor(() => expect(runRequest).toHaveBeenCalledTimes(2), { timeout: 3000 });
    await waitFor(() => expect(screen.queryByText(/Waiting .* before/)).toBeNull());
  });

  it('reports the time spent waiting as its own stat', async () => {
    setup(vi.fn(async () => execOk(200)));
    setField('runner-delay', '150');
    clickRun();
    await waitFor(() => expect(inlineValue('Waiting')).not.toBe(''), { timeout: 3000 });
    await waitFor(() => expect(statValue('Requests')).toBe('2'), { timeout: 3000 });
    // 1 pause of 150 ms between the two requests: shown as ms, not folded into a request.
    const waited = inlineValue('Waiting');
    // Shown in ms or s depending on how long a slow CI box took; never below the 150 ms asked for.
    const ms = waited.endsWith(' ms') ? parseFloat(waited) : parseFloat(waited) * 1000;
    expect(ms).toBeGreaterThanOrEqual(140);
  });

  it('Stop interrupts a long delay immediately', async () => {
    const runRequest = vi.fn(async () => execOk(200));
    setup(runRequest);
    setField('runner-delay', '60000');
    clickRun();
    await waitFor(() => expect(runRequest).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: /Stop/ }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /Stop/ })).toBeNull(), { timeout: 2000 });
    expect(runRequest).toHaveBeenCalledTimes(1);
  });
});

describe('RunnerDialog built-in HTTP 2xx check', () => {
  const httpOption = () => screen.getByRole('switch', { name: 'Require HTTP 2xx' });

  it('is on by default and fails a non-2xx with no script written', async () => {
    const runRequest = vi.fn(async () => execOk(404));
    setup(runRequest, [login]);

    expect(httpOption().getAttribute('aria-checked')).toBe('true');
    clickRun();

    await waitFor(() => expect(statValue('Requests')).toBe('1'));
    expect(passFail().failed).toBe('1');
    // Counted like any assertion, so the run reports it rather than just
    // colouring the status code.
    expect(statValue('Assertions')).toBe('0/1');
    expect(statValue('HTTP 2xx')).toContain('0/1');
  });

  it('treats a redirect as a failure too — only 2xx is success', async () => {
    const runRequest = vi.fn(async () => execOk(302));
    setup(runRequest, [login]);

    clickRun();

    await waitFor(() => expect(statValue('Requests')).toBe('1'));
    expect(passFail().failed).toBe('1');
    expect(statValue('Assertions')).toBe('0/1');
  });

  it('counts a request that never responded as a failed check', async () => {
    const runRequest = vi.fn(async () => execError('ECONNREFUSED'));
    setup(runRequest, [login]);

    clickRun();

    await waitFor(() => expect(statValue('Requests')).toBe('1'));
    expect(statValue('Assertions')).toBe('0/1');
    expect(statValue('HTTP 2xx')).toContain('0/1');
  });

  it('passes a 2xx without inventing a failure', async () => {
    const runRequest = vi.fn(async () => execOk(201));
    setup(runRequest, [login]);

    clickRun();

    await waitFor(() => expect(statValue('Requests')).toBe('1'));
    expect(passFail().passed).toBe('1');
    expect(statValue('Assertions')).toBe('1/1');
  });

  it('turning it off restores the lenient behaviour (3xx passes, no assertions)', async () => {
    const runRequest = vi.fn(async () => execOk(302));
    setup(runRequest, [login]);

    fireEvent.click(httpOption());
    clickRun();

    await waitFor(() => expect(statValue('Requests')).toBe('1'));
    expect(passFail().passed).toBe('1');
    expect(statValue('Assertions')).toBe('0/0');
    // The HTTP tile still reports the truth regardless of the option.
    expect(statValue('HTTP 2xx')).toContain('0/1');
  });

  it('still counts HTTP failures per request in the rollup', async () => {
    const runRequest = vi.fn(async (req: ApiRequest) => (req.name === 'Login' ? execOk(200) : execOk(500)));
    setup(runRequest);

    clickRun();
    await waitFor(() => expect(statValue('Requests')).toBe('2'));

    fireEvent.click(screen.getByRole('tab', { name: 'By request' }));
    const table = within(screen.getByRole('table'));
    expect(within(table.getByText('Login').closest('tr')!).getByText('1/1')).toBeTruthy();
    expect(within(table.getByText('Get user').closest('tr')!).getByText('0/1')).toBeTruthy();
  });
});

describe('RunnerDialog data-driven run', () => {
  const csv = 'userId,token\n1,alpha\n2,beta\n3,gamma\n';

  const loadCsv = async () => {
    vi.mocked(pickDataFile).mockResolvedValue({ name: 'users.csv', text: csv });
    fireEvent.click(screen.getByRole('button', { name: /Select CSV or JSON file/ }));
    await screen.findByText('users.csv');
  };

  it('binds one iteration per row and passes each row as variables', async () => {
    const seen: (VarMap | undefined)[] = [];
    const runRequest = vi.fn(async (_req: ApiRequest, dataVars?: VarMap) => {
      seen.push(dataVars);
      return execOk(200);
    });
    setup(runRequest, [getUser]);

    await loadCsv();
    expect(screen.getByText(/3 rows · 2 columns · comma-separated/)).toBeTruthy();

    clickRun();

    await waitFor(() => expect(statValue('Requests')).toBe('3'));
    expect(seen).toEqual([
      { userId: '1', token: 'alpha' },
      { userId: '2', token: 'beta' },
      { userId: '3', token: 'gamma' },
    ]);
  });

  it('runs only the sampled rows when the row limit is on', async () => {
    const runRequest = vi.fn(async () => execOk(200));
    setup(runRequest, [getUser]);

    await loadCsv();
    fireEvent.click(screen.getByRole('checkbox', { name: /Test with only the first/ }));

    // Default sample is min(10, rows) — here, all three rows; narrow it to one.
    fireEvent.change(screen.getByRole('textbox', { name: 'Rows to run' }), { target: { value: '1' } });
    clickRun();

    await waitFor(() => expect(statValue('Requests')).toBe('1'));
    expect(runRequest).toHaveBeenCalledTimes(1);
  });

  // Second of three rows fails, so "failures only" has something to trim to.
  const runThree = () => {
    let call = 0;
    const runRequest = vi.fn(async () => { call += 1; return execOk(call === 2 ? 500 : 200); });
    setup(runRequest, [getUser]);
    return runRequest;
  };

  const openExport = async (item: RegExp) => {
    fireEvent.click(screen.getByRole('button', { name: /Export/ }));
    const menu = within(await screen.findByRole('menu'));
    fireEvent.click(menu.getByRole('menuitem', { name: item }));
    await waitFor(() => expect(saveStreamedTextFile).toHaveBeenCalled());
  };

  it('exports a CSV whose rows carry the status code and the data that produced them', async () => {
    runThree();
    await loadCsv();
    clickRun();
    await waitFor(() => expect(statValue('Requests')).toBe('3'));

    await openExport(/CSV — all 3 requests/);
    const { name, text } = writtenExport();
    expect(name).toBe('My-collection.run-results.csv');

    const lines = text.split('\n');
    expect(lines[0]).toContain('status,statusText,httpOk,outcome');
    expect(lines[0].endsWith('userId,token')).toBe(true);
    expect(lines).toHaveLength(4);
    expect(lines[1]).toContain('200');
    expect(lines[1].endsWith('1,alpha')).toBe(true);
    expect(lines[2]).toContain('500');
    expect(lines[2]).toContain('fail');
    expect(lines[2].endsWith('2,beta')).toBe(true);
  });

  it('exports failures only when asked — the usual read after a huge run', async () => {
    runThree();
    await loadCsv();
    clickRun();
    await waitFor(() => expect(statValue('Requests')).toBe('3'));

    await openExport(/CSV — failures only \(1\)/);
    const { name, text } = writtenExport();
    expect(name).toBe('My-collection.run-results.failures.csv');

    const lines = text.split('\n');
    // Header plus the single failing row, carrying the data row behind it.
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('500');
    expect(lines[1].endsWith('2,beta')).toBe(true);
  });

  it('streams the JSON report as valid, parseable JSON', async () => {
    runThree();
    await loadCsv();
    clickRun();
    await waitFor(() => expect(statValue('Requests')).toBe('3'));

    await openExport(/JSON — all 3 requests/);

    const { name, text } = writtenExport();
    expect(name).toBe('My-collection.run-results.json');

    // The point of chunking is that the pieces still form one valid document.
    const report = JSON.parse(text);
    expect(report.collection).toBe('My collection');
    expect(report.summary.requests).toMatchObject({ executed: 3, failed: 1 });
    expect(report.summary.http).toMatchObject({ ok2xx: 2, notOk: 1 });
    expect(report.runs).toHaveLength(3);
    expect(report.runs[1]).toMatchObject({ status: 500, httpOk: false, outcome: 'fail' });
    expect(report.runs[1].iterationData).toEqual({ userId: '2', token: 'beta' });
    // The failure index is present alongside the full run list.
    expect(report.summary.failures).toHaveLength(1);
    expect(report.summary.failuresTruncated).toBe(false);
  });

});
