import { describe, expect, it } from 'vitest';
import { readImport } from './importFile';

const json = (v: unknown) => JSON.stringify(v);

describe('readImport', () => {
  it('takes a Postman collection', async () => {
    const r = await readImport(json({ info: { name: 'Shop' }, item: [{ name: 'List', request: { method: 'GET', url: 'https://api.test' } }] }), 'shop.json');
    expect(r.kind === 'collection' && r.collection.name).toBe('Shop');
  });

  it('takes a Postman environment, keeping disabled and secret values marked', async () => {
    const r = await readImport(json({ name: 'Dev', values: [{ key: 'a', value: '1', enabled: true }, { key: 'b', value: '2', enabled: false, type: 'secret' }] }));
    if (r.kind !== 'environment') throw new Error('expected an environment');
    expect(r.environment.name).toBe('Dev');
    expect(r.environment.variables.map((v) => [v.key, v.enabled, !!v.secret])).toEqual([['a', true, false], ['b', false, true]]);
  });

  it('takes an OpenAPI spec, as JSON or YAML', async () => {
    const yaml = 'openapi: 3.0.0\ninfo:\n  title: Pets\n  version: "1"\npaths:\n  /pets:\n    get:\n      summary: List\n      responses: {}\n';
    const r = await readImport(yaml, 'pets.yaml');
    expect(r.kind === 'collection' && r.collection.name).toBe('Pets');
  });

  it('takes a cURL command', async () => {
    const r = await readImport("curl -X POST https://api.test/login -d '{}'");
    expect(r.kind === 'request' && [r.request.method, r.request.url]).toEqual(['POST', 'https://api.test/login']);
  });

  it('refuses a cURL command with no URL, and anything it does not know', async () => {
    await expect(readImport('curl -X POST')).rejects.toThrow(/no URL/);
    await expect(readImport(json({ hello: 1 }), 'notes.json')).rejects.toThrow(/^notes\.json is not a Postman/);
    await expect(readImport(json([1, 2]))).rejects.toThrow(/^This text is not a Postman/);
  });
});
