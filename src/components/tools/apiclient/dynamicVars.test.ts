import { describe, expect, it } from 'vitest';
import { DYNAMIC_VAR_HINTS, expandDynamicVars, expandRequest } from './dynamicVars';
import { newKeyValue, newRequest } from './types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('expandDynamicVars', () => {
  it('generates the values Postman documents', () => {
    expect(expandDynamicVars('{{$guid}}')).toMatch(UUID);
    expect(expandDynamicVars('{{ $randomUUID }}')).toMatch(UUID);
    expect(Math.abs(Number(expandDynamicVars('{{$timestamp}}')) - Date.now() / 1000)).toBeLessThan(5);
    expect(expandDynamicVars('{{$isoTimestamp}}')).toMatch(/^\d{4}-\d\d-\d\dT.*Z$/);
    const n = Number(expandDynamicVars('{{$randomInt}}'));
    expect(Number.isInteger(n) && n >= 0 && n <= 1000).toBe(true);
    expect(expandDynamicVars('{{$randomEmail}}')).toMatch(/^[a-z.]+\d+@example\.com$/);
  });

  it('replaces every name it advertises', () => {
    for (const name of Object.keys(DYNAMIC_VAR_HINTS)) expect(expandDynamicVars(`{{${name}}}`)).not.toContain('{{');
  });

  it('gives each occurrence its own value', () => {
    const [a, b] = expandDynamicVars('{{$guid}} {{$guid}}').split(' ');
    expect(a).not.toBe(b);
  });

  it('leaves ordinary variables, unknown names and Object members alone', () => {
    const text = '{{host}} {{$nope}} {{$constructor}} $guid';
    expect(expandDynamicVars(text)).toBe(text);
  });
});

describe('expandRequest', () => {
  it('covers the URL, tables, body and auth without touching the original', () => {
    const req = newRequest({
      url: 'https://api.test/{{$guid}}',
      params: [newKeyValue('t', '{{$timestamp}}')],
      headers: [newKeyValue('X-Id', '{{$guid}}')],
      body: { mode: 'json', raw: '{"id":"{{$guid}}"}', form: [newKeyValue('a', '{{$randomInt}}')] },
    });
    const before = JSON.stringify(req);
    expect(JSON.stringify(expandRequest(req))).not.toContain('{{$');
    expect(JSON.stringify(req)).toBe(before);
  });
});
