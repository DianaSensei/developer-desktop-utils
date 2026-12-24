import { describe, expect, it } from 'vitest';
import { keepAuth, keepRows, maskAuth, maskRequest, maskRows } from './mcpSecrets';
import { REDACTED_PLACEHOLDER as MASK } from './redact';
import { newAuth, newRequest, type KeyValue } from './types';

const row = (key: string, value: string, extra: Partial<KeyValue> = {}): KeyValue => ({ id: key, key, value, enabled: true, ...extra });

describe('what an MCP client sees of stored credentials', () => {
  it('masks passwords, tokens and keys, and shows variables and names', () => {
    const auth = { ...newAuth(), type: 'basic' as const, username: 'ada', password: 'hunter2', token: '{{token}}' };
    auth.apiKey = { ...auth.apiKey, key: 'X-Key', value: 'k-1' };
    auth.oauth2 = { ...auth.oauth2, clientId: 'id', clientSecret: 's', password: '' };
    const seen = maskAuth(auth);
    expect(seen).toMatchObject({ username: 'ada', password: MASK, token: '{{token}}', apiKey: { key: 'X-Key', value: MASK }, oauth2: { clientId: 'id', clientSecret: MASK, password: '' } });
    expect(keepAuth(seen, auth)).toEqual(auth);
  });

  it('masks secret rows and credential headers only', () => {
    const rows = [row('host', 'a'), row('key', 'b', { secret: true }), row('Authorization', 'Bearer x'), row('X-Api-Key', '{{key}}')];
    expect(maskRows(rows).map((r) => r.value)).toEqual(['a', MASK, MASK, '{{key}}']);
    expect(keepRows(maskRows(rows), rows)).toEqual(rows);
  });

  it('a mask sent back finds its value by name when the client made new rows', () => {
    const stored = [row('key', 'real', { secret: true })];
    expect(keepRows([row('key', MASK, { id: 'new' })], stored)[0].value).toBe('real');
    // Never stored: an empty value, not a row of dots sent as a password.
    expect(keepRows([row('other', MASK)], stored)[0].value).toBe('');
  });

  it('leaves the stored request itself alone', () => {
    const request = newRequest({ headers: [row('Cookie', 'sid=1')] });
    expect(maskRequest(request).headers[0].value).toBe(MASK);
    expect(request.headers[0].value).toBe('sid=1');
  });
});
