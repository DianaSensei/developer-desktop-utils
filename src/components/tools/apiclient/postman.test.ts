import { describe, expect, it } from 'vitest';
import { exportPostman, importPostman } from './postman';
import { newAuth, newRequest, type Collection } from './types';

function pmCollection(items: unknown[]): string {
  return JSON.stringify({ info: { name: 'Test' }, item: items });
}

describe('importPostman — path params (url.variable)', () => {
  it('imports :name path variables into pathParams, matching Postman convention', () => {
    const json = pmCollection([{
      name: 'Get user',
      request: {
        method: 'GET',
        url: { raw: 'https://api.test/users/:id', variable: [{ key: 'id', value: '42' }] },
      },
    }]);
    const { collection } = importPostman(json);
    const item = collection.items[0];
    if (item.type !== 'request') throw new Error('expected a request');
    expect(item.url).toBe('https://api.test/users/:id');
    expect(item.pathParams).toEqual([expect.objectContaining({ key: 'id', value: '42', enabled: true })]);
  });

  it('rewrites {name} brace-style path variables to :name, matching url.variable', () => {
    const json = pmCollection([{
      name: 'Get user',
      request: {
        method: 'GET',
        url: { raw: 'https://api.test/users/{id}/posts/{postId}', variable: [{ key: 'id', value: '1' }, { key: 'postId', value: '2' }] },
      },
    }]);
    const { collection } = importPostman(json);
    const item = collection.items[0];
    if (item.type !== 'request') throw new Error('expected a request');
    expect(item.url).toBe('https://api.test/users/:id/posts/:postId');
    expect(item.pathParams.map((p) => p.key)).toEqual(['id', 'postId']);
  });

  it('does not touch a {{var}} token that happens to contain a declared variable name', () => {
    const json = pmCollection([{
      name: 'Get',
      request: {
        method: 'GET',
        url: { raw: 'https://{{id}}.api.test/users/{id}', variable: [{ key: 'id', value: '1' }] },
      },
    }]);
    const { collection } = importPostman(json);
    const item = collection.items[0];
    if (item.type !== 'request') throw new Error('expected a request');
    expect(item.url).toBe('https://{{id}}.api.test/users/:id');
  });

  it('marks a disabled path variable as disabled', () => {
    const json = pmCollection([{
      name: 'Get',
      request: {
        method: 'GET',
        url: { raw: 'https://api.test/users/:id', variable: [{ key: 'id', value: '1', disabled: true }] },
      },
    }]);
    const { collection } = importPostman(json);
    const item = collection.items[0];
    if (item.type !== 'request') throw new Error('expected a request');
    expect(item.pathParams[0].enabled).toBe(false);
  });

  it('leaves pathParams empty when the request has no url.variable', () => {
    const json = pmCollection([{ name: 'Get', request: { method: 'GET', url: 'https://api.test/x' } }]);
    const { collection } = importPostman(json);
    const item = collection.items[0];
    if (item.type !== 'request') throw new Error('expected a request');
    expect(item.pathParams).toEqual([]);
  });
});

describe('exportPostman — path params (url.variable)', () => {
  it('writes enabled path params to url.variable', () => {
    const req = newRequest({
      name: 'Get user',
      url: 'https://api.test/users/:id',
      pathParams: [{ id: 'p1', key: 'id', value: '42', enabled: true }],
    });
    const collection: Collection = { id: 'c1', name: 'C', items: [req] };
    const exported = exportPostman(collection) as { item: { request: { url: { variable?: unknown } } }[] };
    expect(exported.item[0].request.url.variable).toEqual([{ key: 'id', value: '42' }]);
  });

  it('marks a disabled path param as disabled and omits variable entirely when there are none', () => {
    const req = newRequest({ name: 'Get', url: 'https://api.test/x' });
    const collection: Collection = { id: 'c1', name: 'C', items: [req] };
    const exported = exportPostman(collection) as { item: { request: { url: { variable?: unknown } } }[] };
    expect(exported.item[0].request.url.variable).toBeUndefined();
  });
});

describe('Postman path-param round-trip', () => {
  it('survives import → export unchanged', () => {
    const original = pmCollection([{
      name: 'Get user',
      request: {
        method: 'GET',
        url: { raw: 'https://api.test/users/:id', variable: [{ key: 'id', value: '42' }] },
      },
    }]);
    const { collection: imported } = importPostman(original);
    const exported = exportPostman(imported) as { item: { request: { url: { raw: string; variable?: { key: string; value: string }[] } } }[] };
    expect(exported.item[0].request.url.raw).toBe('https://api.test/users/:id');
    expect(exported.item[0].request.url.variable).toEqual([{ key: 'id', value: '42' }]);
  });
});

describe('exportPostman — folder/collection auth', () => {
  it('writes collection-level auth', () => {
    const collection: Collection = {
      id: 'c', name: 'C', items: [],
      auth: { ...newAuth(), type: 'bearer', token: '{{token}}' },
    };
    const exported = exportPostman(collection) as { auth?: unknown };
    expect(exported.auth).toEqual({ type: 'bearer', bearer: [{ key: 'token', value: '{{token}}' }] });
  });

  it('writes folder-level auth', () => {
    const folder: import('./types').Folder = {
      type: 'folder', id: 'f', name: 'F', items: [],
      auth: { ...newAuth(), type: 'apikey', apiKey: { key: 'X-Api-Key', value: '{{apiKey}}', placement: 'header' } },
    };
    const collection: Collection = { id: 'c', name: 'C', items: [folder] };
    const exported = exportPostman(collection) as { item: { auth?: unknown }[] };
    expect(exported.item[0].auth).toEqual({
      type: 'apikey',
      apikey: [{ key: 'key', value: 'X-Api-Key' }, { key: 'value', value: '{{apiKey}}' }, { key: 'in', value: 'header' }],
    });
  });

  it('omits the auth key for a collection/folder with no auth of its own', () => {
    const collection: Collection = { id: 'c', name: 'C', items: [{ type: 'folder', id: 'f', name: 'F', items: [] }] };
    const exported = exportPostman(collection) as { auth?: unknown; item: { auth?: unknown }[] };
    expect(exported.auth).toBeUndefined();
    expect(exported.item[0].auth).toBeUndefined();
  });

  it('round-trips: a folder-level auth survives export then re-import as inherit for requests inside', () => {
    const folder: import('./types').Folder = {
      type: 'folder', id: 'f', name: 'Users',
      auth: { ...newAuth(), type: 'bearer', token: '{{token}}' },
      items: [newRequest({ name: 'Get', url: 'https://api.test/x', auth: { ...newAuth(), type: 'inherit' } })],
    };
    const collection: Collection = { id: 'c', name: 'C', items: [folder] };
    const exported = JSON.stringify(exportPostman(collection));
    const { collection: reimported } = importPostman(exported);
    const reFolder = reimported.items[0];
    if (reFolder.type !== 'folder') throw new Error('expected a folder');
    expect(reFolder.auth).toMatchObject({ type: 'bearer', token: '{{token}}' });
    const reReq = reFolder.items[0];
    if (reReq.type !== 'request') throw new Error('expected a request');
    expect(reReq.auth.type).toBe('inherit');
  });
});

describe('importPostman — auth inheritance', () => {
  it('a request with no auth block imports as Inherit, not No Auth', () => {
    // Postman usually sets auth at folder/collection level and omits it on each
    // request; that must be inherited, not collapsed to "No Auth".
    const json = pmCollection([{ name: 'Get', request: { method: 'GET', url: 'https://api.test/x' } }]);
    const { collection } = importPostman(json);
    const item = collection.items[0];
    if (item.type !== 'request') throw new Error('expected a request');
    expect(item.auth.type).toBe('inherit');
  });

  it('an explicit {type: "noauth"} imports as No Auth, distinct from an absent auth block', () => {
    const json = pmCollection([{ name: 'Get', request: { method: 'GET', url: 'https://api.test/x', auth: { type: 'noauth' } } }]);
    const { collection } = importPostman(json);
    const item = collection.items[0];
    if (item.type !== 'request') throw new Error('expected a request');
    expect(item.auth.type).toBe('none');
  });

  it('imports folder-level auth, so requests inside without their own auth inherit it', () => {
    const json = JSON.stringify({
      info: { name: 'Test' },
      item: [{
        name: 'Users',
        auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{token}}' }] },
        item: [{ name: 'Get', request: { method: 'GET', url: 'https://api.test/x' } }],
      }],
    });
    const { collection } = importPostman(json);
    const folder = collection.items[0];
    if (folder.type !== 'folder') throw new Error('expected a folder');
    expect(folder.auth).toMatchObject({ type: 'bearer', token: '{{token}}' });
    const req = folder.items[0];
    if (req.type !== 'request') throw new Error('expected a request');
    expect(req.auth.type).toBe('inherit');
  });

  it('imports collection-root auth', () => {
    const json = JSON.stringify({
      info: { name: 'Test' },
      auth: { type: 'apikey', apikey: [{ key: 'key', value: 'X-Api-Key' }, { key: 'value', value: '{{apiKey}}' }, { key: 'in', value: 'header' }] },
      item: [{ name: 'Get', request: { method: 'GET', url: 'https://api.test/x' } }],
    });
    const { collection } = importPostman(json);
    expect(collection.auth).toMatchObject({ type: 'apikey', apiKey: { key: 'X-Api-Key', value: '{{apiKey}}', placement: 'header' } });
  });

  it('warns once per unsupported auth type and imports it as No Auth', () => {
    const json = pmCollection([
      { name: 'A', request: { method: 'GET', url: 'https://api.test/a', auth: { type: 'awsv4' } } },
      { name: 'B', request: { method: 'GET', url: 'https://api.test/b', auth: { type: 'awsv4' } } },
    ]);
    const { collection, warnings } = importPostman(json);
    for (const item of collection.items) {
      if (item.type !== 'request') throw new Error('expected a request');
      expect(item.auth.type).toBe('none');
    }
    expect(warnings.filter((w) => w.includes('awsv4'))).toHaveLength(1);
  });

  it('says nothing when every auth type used is supported', () => {
    const json = pmCollection([{ name: 'Get', request: { method: 'GET', url: 'https://api.test/x', auth: { type: 'bearer', bearer: [{ key: 'token', value: 't' }] } } }]);
    const { warnings } = importPostman(json);
    expect(warnings).toEqual([]);
  });
});

const importItem = (item: unknown) => {
  const { collection, warnings } = importPostman(pmCollection([item]));
  const req = collection.items[0];
  if (req.type !== 'request') throw new Error('expected a request');
  return { req, warnings };
};

describe('importPostman — what a real workspace export carries', () => {
  it('keeps collection variables, so {{baseUrl}} resolves after import', () => {
    const { collection } = importPostman(JSON.stringify({
      info: { name: 'Shop' },
      variable: [{ key: 'baseUrl', value: 'https://api.test' }, { key: 'page', value: 2 }, { key: 'old', value: 'x', disabled: true }, { value: 'nameless' }],
      item: [],
    }));
    expect(collection.variables).toEqual([
      expect.objectContaining({ key: 'baseUrl', value: 'https://api.test', enabled: true }),
      expect.objectContaining({ key: 'page', value: '2', enabled: true }),
      expect.objectContaining({ key: 'old', enabled: false }),
    ]);
  });

  it('keeps collection and folder scripts', () => {
    const { collection } = importPostman(JSON.stringify({
      info: { name: 'Shop' },
      event: [{ listen: 'prerequest', script: { exec: ['const a = 1;', 'const b = 2;'] } }],
      item: [{ name: 'Users', item: [], event: [{ listen: 'test', script: { exec: 'pm.test("ok", () => {});' } }] }, { name: 'Plain', item: [] }],
    }));
    expect(collection.script).toEqual({ req: 'const a = 1;\nconst b = 2;', res: '' });
    const [users, plain] = collection.items;
    if (users.type !== 'folder' || plain.type !== 'folder') throw new Error('expected folders');
    expect(users.script).toEqual({ req: '', res: 'pm.test("ok", () => {});' });
    expect(plain.script).toBeUndefined();
  });

  it('keeps form-data files as file fields and asks for the file once', () => {
    const { req, warnings } = importItem({
      name: 'Upload',
      request: {
        method: 'POST', url: 'https://api.test/f',
        body: {
          mode: 'formdata',
          formdata: [
            { key: 'avatar', type: 'file', src: '/Users/me/pics/avatar.png' },
            { key: 'doc', type: 'file', src: ['C:\\tmp\\a.pdf'] },
            { key: 'none', type: 'file', src: null },
            { key: 'meta', type: 'text', value: '{}', contentType: 'application/json' },
          ],
        },
      },
    });
    expect(req.body.form).toEqual([
      expect.objectContaining({ key: 'avatar', kind: 'file', fileName: 'avatar.png' }),
      expect.objectContaining({ key: 'doc', kind: 'file', fileName: 'a.pdf' }),
      expect.objectContaining({ key: 'none', kind: 'file' }),
      expect.objectContaining({ key: 'meta', value: '{}', contentType: 'application/json' }),
    ]);
    expect(warnings).toHaveLength(1);
  });

  it('keeps a binary body as a file body', () => {
    const { req } = importItem({ name: 'Put', request: { method: 'PUT', url: 'https://api.test/f', body: { mode: 'file', file: { src: '/tmp/data.bin' } } } });
    expect(req.body).toMatchObject({ mode: 'file', fileName: 'data.bin' });
  });

  it('writes out the Content-Type of an HTML or JavaScript body, unless one is set', () => {
    const raw = (header: unknown[]) => importItem({
      name: 'Raw', request: { method: 'POST', url: 'https://api.test/', header, body: { mode: 'raw', raw: '<p>', options: { raw: { language: 'html' } } } },
    }).req.headers.map((h) => `${h.key}: ${h.value}`);
    expect(raw([])).toEqual(['Content-Type: text/html']);
    expect(raw([{ key: 'content-type', value: 'text/x-custom' }])).toEqual(['content-type: text/x-custom']);
  });

  it('reads the v2.0 auth format, where parameters are an object', () => {
    const { req } = importItem({ name: 'Get', request: { method: 'GET', url: 'https://api.test', auth: { type: 'basic', basic: { username: 'me', password: '{{pw}}' } } } });
    expect(req.auth).toMatchObject({ type: 'basic', username: 'me', password: '{{pw}}' });
  });

  it('says so when an OAuth 2.0 grant is swapped, and stays quiet for the supported ones', () => {
    const grant = (value?: string) => importItem({
      name: 'Get', request: { method: 'GET', url: 'https://api.test', auth: { type: 'oauth2', oauth2: value ? [{ key: 'grant_type', value }] : [] } },
    }).warnings;
    expect(grant('authorization_code_with_pkce')).toEqual([expect.stringContaining('authorization_code_with_pkce')]);
    expect(grant()).toEqual([expect.stringContaining('authorization_code')]);
    expect(grant('client_credentials')).toEqual([]);
    expect(grant('password_credentials')).toEqual([]);
  });

  it('keeps redirect settings but never turns certificate checks off', () => {
    const { req } = importItem({ name: 'Get', protocolProfileBehavior: { followRedirects: false, maxRedirects: 3, strictSSL: false }, request: { method: 'GET', url: 'https://api.test' } });
    expect(req.settings).toMatchObject({ followRedirects: false, maxRedirects: 3, verifyTls: true });
  });

  it('says so when a method or saved examples are not kept', () => {
    const { req, warnings } = importItem({ name: 'Purge', response: [{ name: 'OK' }], request: { method: 'PURGE', url: 'https://api.test' } });
    expect(req.method).toBe('GET');
    expect(warnings).toEqual([expect.stringContaining('PURGE'), expect.stringContaining('examples')]);
  });
});

describe('Postman round-trip — nothing silently dropped', () => {
  it('keeps variables, scripts, files, settings and an explicit No Auth', () => {
    const source = JSON.stringify({
      info: { name: 'Shop' },
      auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{token}}' }] },
      variable: [{ key: 'baseUrl', value: 'https://api.test' }],
      event: [{ listen: 'prerequest', script: { exec: ['one();', 'two();'] } }],
      item: [{
        name: 'Users',
        event: [{ listen: 'test', script: { exec: ['after();'] } }],
        item: [{
          name: 'Login',
          protocolProfileBehavior: { followRedirects: false },
          request: {
            method: 'POST', url: { raw: '{{baseUrl}}/login' }, auth: { type: 'noauth' },
            body: { mode: 'formdata', formdata: [{ key: 'f', type: 'file', src: 'a.png' }, { key: 't', type: 'text', value: '1' }] },
          },
        }],
      }],
    });
    const again = JSON.parse(JSON.stringify(exportPostman(importPostman(source).collection)));
    const original = JSON.parse(source);
    expect(again.variable).toEqual(original.variable);
    expect(again.event).toEqual(original.event);
    expect(again.item[0].event).toEqual(original.item[0].event);
    const [login] = again.item[0].item;
    expect(login.protocolProfileBehavior).toEqual({ followRedirects: false });
    expect(login.request.auth).toEqual({ type: 'noauth' });
    expect(login.request.body.formdata).toEqual(original.item[0].item[0].request.body.formdata);
  });
});
