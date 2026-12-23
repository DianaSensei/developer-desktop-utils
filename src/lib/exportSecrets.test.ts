import { describe, expect, it } from 'vitest';
import { withoutSecrets } from './exportSecrets';

const auth = (over: object) => ({
  type: 'bearer', token: '', username: '', password: '',
  apiKey: { key: '', value: '', placement: 'header' },
  oauth2: { grantType: 'client_credentials', tokenUrl: '', clientId: '', clientSecret: '', scope: '', username: '', password: '' },
  ...over,
});

const collections = [{
  id: 'c', name: 'Pay', auth: auth({ token: 'tok-LEAK' }),
  variables: [{ id: 'v', key: 'pin', value: 'LEAK', enabled: true, secret: true }, { id: 'w', key: 'host', value: 'x.vn', enabled: true }],
  items: [{
    type: 'folder', id: 'f', name: 'F', items: [{
      type: 'request', id: 'r', name: 'R', url: 'https://x.vn', auth: auth({
        type: 'oauth2', username: 'an', password: 'LEAK',
        apiKey: { key: 'X-Key', value: 'LEAK', placement: 'header' },
        oauth2: { clientId: 'id', clientSecret: 'LEAK', password: '{{pw}}' },
      }),
      headers: [
        { id: 'h', key: 'Authorization', value: 'Bearer LEAK', enabled: true },
        { id: 'i', key: 'cookie', value: 'sid=LEAK', enabled: false },
        { id: 'j', key: 'X-Api-Key', value: '{{key}}', enabled: true },
        { id: 'k', key: 'Accept', value: 'application/json', enabled: true },
      ],
    }],
  }],
}];

describe('withoutSecrets', () => {
  it('blanks credentials typed into requests and keeps everything else', () => {
    const out = withoutSecrets('api-client', { 'apiclient:collections': JSON.stringify(collections), 'apiclient:layout:v2': '"vertical"' });
    expect(out['apiclient:collections']).not.toContain('LEAK');
    const [c] = JSON.parse(out['apiclient:collections']);
    const r = c.items[0].items[0];
    expect(r.auth).toMatchObject({ type: 'oauth2', username: 'an', apiKey: { key: 'X-Key', value: '' }, oauth2: { clientId: 'id', password: '{{pw}}' } });
    expect(r.headers.map((h: { value: string }) => h.value)).toEqual(['', '', '{{key}}', 'application/json']);
    expect(c.variables.map((v: { value: string }) => v.value)).toEqual(['', 'x.vn']);
    expect(out['apiclient:layout:v2']).toBe('"vertical"');
  });

  it('leaves out cookies, history and data it cannot check', () => {
    expect(withoutSecrets('api-client', {
      'apiclient:cookies': '[{"value":"LEAK"}]', 'apiclient:history': '[]', 'apiclient:collections': '{broken',
    })).toEqual({});
  });

  it('does not touch other tools', () => {
    const data = { input: '{"auth":{"token":"x"}}' };
    expect(withoutSecrets('json', data)).toEqual(data);
  });
});
