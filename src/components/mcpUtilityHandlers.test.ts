import { describe, expect, it, vi } from 'vitest';
import { utilityHandlers } from './mcpUtilityHandlers';

const signal = new AbortController().signal;
const run = (tool: string, args: Record<string, unknown>) => utilityHandlers[tool](args, { signal, progress: () => {} });

const queryDns = vi.hoisted(() => vi.fn());
vi.mock('@/lib/network', async (original) => ({
  ...(await original<typeof import('@/lib/network')>()),
  queryDns,
  listListeningPorts: async () => [{ localPort: 3000, processName: 'node' }, { localPort: 5432, processName: 'postgres' }],
}));

describe('data_convert', () => {
  it('converts between formats', async () => {
    expect(await run('data_convert', { text: '{"a":{"b":[1,2]}}', from: 'json', to: 'yaml' })).toEqual({ text: 'a:\n  b:\n    - 1\n    - 2\n' });
    expect(await run('data_convert', { text: 'a = 1', from: 'toml', to: 'json', indent: 1 })).toEqual({ text: '{\n "a": 1\n}' });
  });
  it('explains what it cannot do', async () => {
    await expect(run('data_convert', { text: '[1]', from: 'json', to: 'toml' })).rejects.toThrow('TOML needs a table');
    await expect(run('data_convert', { text: '', from: 'csv', to: 'json' })).rejects.toThrow('"from" must be one of');
  });
});

describe('time_convert', () => {
  it('reads Unix time and wall time in a zone', async () => {
    const out = await run('time_convert', { time: '1735689600', timeZone: 'Asia/Ho_Chi_Minh' });
    expect(out).toMatchObject({ utc: '2025-01-01T00:00:00.000Z', inTimeZone: '2025-01-01T07:00:00+07:00', weekday: 'Wednesday', unixSeconds: 1735689600 });
    expect(await run('time_convert', { time: '2025-01-01 07:00', timeZone: 'Asia/Ho_Chi_Minh' })).toMatchObject({ unixSeconds: 1735689600 });
  });
  it('defaults to now, and names a bad zone or time', async () => {
    const { unixSeconds } = (await run('time_convert', {})) as { unixSeconds: number };
    expect(Math.abs(unixSeconds - Date.now() / 1000)).toBeLessThan(5);
    await expect(run('time_convert', { timeZone: 'Hanoi' })).rejects.toThrow('not a time zone');
    await expect(run('time_convert', { time: 'soon' })).rejects.toThrow('could not be read');
  });
});

describe('list_ports', () => {
  it('lists all, or who uses one', async () => {
    expect(await run('list_ports', {})).toHaveLength(2);
    expect(await run('list_ports', { port: 5432 })).toEqual([{ localPort: 5432, processName: 'postgres' }]);
  });
});

describe('cron_next_runs', () => {
  it('tells the flavor by the number of fields', async () => {
    const out = (await run('cron_next_runs', { expression: '0 9 * * MON', count: 2 })) as { flavor: string; runs: string[] };
    expect(out.flavor).toBe('linux');
    expect(out.runs).toHaveLength(2);
    for (const at of out.runs) expect(at).toMatch(/T09:00:00/);
    expect(await run('cron_next_runs', { expression: '0 0 9 ? * 2 2099' })).toMatchObject({ flavor: 'quartz' });
  });
  it('refuses what it cannot read, and says when it never runs', async () => {
    await expect(run('cron_next_runs', { expression: '* * *' })).rejects.toThrow('has 3 fields');
    await expect(run('cron_next_runs', { expression: '99 * * * *' })).rejects.toThrow('"99" is wrong here');
    expect(await run('cron_next_runs', { expression: '0 0 30 2 *' })).toMatchObject({ runs: [], note: expect.stringContaining('8 years') });
  });
});

describe('dns_lookup', () => {
  it('answers short rows, from the resolver that was asked for', async () => {
    queryDns.mockResolvedValue({ status: 0, statusName: 'NOERROR', ad: false, answers: [{ name: 'example.com', type: 1, typeName: 'A', ttl: 60, data: '192.0.2.1' }], authority: [] });
    expect(await run('dns_lookup', { name: 'example.com', resolver: 'google' })).toEqual({
      resolver: 'Google · 8.8.8.8', status: 'NOERROR', answers: [{ name: 'example.com', type: 'A', ttl: 60, data: '192.0.2.1' }],
    });
    expect(queryDns).toHaveBeenCalledWith('example.com', 'A', expect.objectContaining({ id: 'google' }), false, signal);
  });
});
