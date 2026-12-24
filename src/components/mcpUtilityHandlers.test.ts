import { describe, expect, it, vi } from 'vitest';
import { utilityHandlers as h } from './mcpUtilityHandlers';

vi.mock('@/lib/network', () => ({
  listListeningPorts: async () => [{ localPort: 3000, processName: 'node' }, { localPort: 5432, processName: 'postgres' }],
}));

describe('data_convert', () => {
  it('converts between formats', async () => {
    expect(await h.data_convert({ text: '{"a":{"b":[1,2]}}', from: 'json', to: 'yaml' })).toEqual({ text: 'a:\n  b:\n    - 1\n    - 2\n' });
    expect(await h.data_convert({ text: 'a = 1', from: 'toml', to: 'json', indent: 1 })).toEqual({ text: '{\n "a": 1\n}' });
  });
  it('explains what it cannot do', async () => {
    await expect(h.data_convert({ text: '[1]', from: 'json', to: 'toml' })).rejects.toThrow('TOML needs a table');
    await expect(h.data_convert({ text: '', from: 'csv', to: 'json' })).rejects.toThrow('"from" must be one of');
  });
});

describe('time_convert', () => {
  it('reads Unix time and wall time in a zone', async () => {
    const out = await h.time_convert({ time: '1735689600', timeZone: 'Asia/Ho_Chi_Minh' });
    expect(out).toMatchObject({ utc: '2025-01-01T00:00:00.000Z', inTimeZone: '2025-01-01T07:00:00+07:00', weekday: 'Wednesday', unixSeconds: 1735689600 });
    expect(await h.time_convert({ time: '2025-01-01 07:00', timeZone: 'Asia/Ho_Chi_Minh' })).toMatchObject({ unixSeconds: 1735689600 });
  });
  it('defaults to now, and names a bad zone or time', async () => {
    const { unixSeconds } = (await h.time_convert({})) as { unixSeconds: number };
    expect(Math.abs(unixSeconds - Date.now() / 1000)).toBeLessThan(5);
    await expect(h.time_convert({ timeZone: 'Hanoi' })).rejects.toThrow('not a time zone');
    await expect(h.time_convert({ time: 'soon' })).rejects.toThrow('could not be read');
  });
});

describe('list_ports', () => {
  it('lists all, or who uses one', async () => {
    expect(await h.list_ports({})).toHaveLength(2);
    expect(await h.list_ports({ port: 5432 })).toEqual([{ localPort: 5432, processName: 'postgres' }]);
  });
});
