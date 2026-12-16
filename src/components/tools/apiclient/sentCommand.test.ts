import { describe, expect, it } from 'vitest';
import { commandOnly, describeSentRequest, formatCommand, quoteArg, type SentRequest } from './sentCommand';

const base = (over: Partial<SentRequest> = {}): SentRequest => ({
  engine: 'native',
  method: 'GET',
  url: 'https://api.test/x?a=1&b=2',
  headers: [],
  body: { kind: 'none' },
  followRedirects: true,
  maxRedirects: 5,
  verifyTls: true,
  ...over,
});

describe('quoteArg', () => {
  it('leaves plain words and quotes the rest', () => {
    expect(quoteArg('--max-redirs')).toBe('--max-redirs');
    expect(quoteArg('=http,https')).toBe('=http,https');
    expect(quoteArg('@-')).toBe('@-');
    expect(quoteArg('')).toBe("''");
    expect(quoteArg('a b')).toBe("'a b'");
    expect(quoteArg('https://x/?a=1&b=2')).toBe("'https://x/?a=1&b=2'");
    expect(quoteArg("it's")).toBe("'it'\\''s'");
    expect(quoteArg('{"a":1}')).toBe("'{\"a\":1}'");
  });
});

describe('formatCommand', () => {
  it('puts set-up options on the first line and one option per line after it', () => {
    expect(formatCommand([['-q'], ['-L'], ['--max-redirs', '5'], ['-X', 'PUT'], ['-H', 'A: 1'], ['--url', 'https://a.test']]))
      .toBe("curl -q -L --max-redirs 5 \\\n  -X PUT \\\n  -H 'A: 1' \\\n  --url https://a.test");
  });
  it('does not leave a bare `curl` line when there is no set-up option', () => {
    expect(formatCommand([['-X', 'PUT'], ['--url', 'https://a.test']])).toBe('curl -X PUT \\\n  --url https://a.test');
  });
});

describe('describeSentRequest — Standard and Native', () => {
  it('prints method, headers in order, body and URL', () => {
    const text = describeSentRequest(base({
      method: 'post',
      headers: [['Cookie', 'sid=abc'], ['Content-Type', 'application/json']],
      body: { kind: 'text', text: '{"a":1}' },
    }));
    expect(commandOnly(text)).toBe([
      'curl -L --max-redirs 5 \\',
      '  -X POST \\',
      "  -H 'Cookie: sid=abc' \\",
      "  -H 'Content-Type: application/json' \\",
      "  --data-raw '{\"a\":1}' \\",
      "  --url 'https://api.test/x?a=1&b=2'",
    ].join('\n'));
  });

  it('names the engine and what it adds itself', () => {
    expect(describeSentRequest(base({ engine: 'native' }))).toMatch(/^# Native engine\. It also adds Host, Accept, Accept-Encoding and Content-Length/);
    expect(describeSentRequest(base({ engine: 'standard' }))).toMatch(/^# Standard engine\. It may also add/);
  });

  it('omits -X for GET, uses --head for HEAD and always names other methods', () => {
    expect(describeSentRequest(base())).not.toContain('-X');
    expect(describeSentRequest(base({ method: 'HEAD' }))).toContain('--head');
    expect(describeSentRequest(base({ method: 'delete' }))).toContain('-X DELETE');
  });

  it('shows redirect and TLS settings as flags', () => {
    expect(commandOnly(describeSentRequest(base({ followRedirects: false })))).not.toContain('-L');
    expect(commandOnly(describeSentRequest(base({ verifyTls: false })))).toContain('curl -L --max-redirs 5 -k');
  });

  it('hides the empty Origin that only tells the engine to send none', () => {
    const text = describeSentRequest(base({ headers: [['Origin', ''], ['User-Agent', 'DevTool/1.0']] }));
    expect(text).not.toContain('Origin');
    expect(text).toContain("'User-Agent: DevTool/1.0'");
  });

  it('keeps an Origin the request set, and writes an empty header as `Name;`', () => {
    const text = describeSentRequest(base({ headers: [['Origin', 'https://app.test'], ['X-Empty', '']] }));
    expect(text).toContain("'Origin: https://app.test'");
    expect(text).toContain("'X-Empty;'");
  });

  it('sends an empty body explicitly for POST/PUT/PATCH only', () => {
    expect(describeSentRequest(base({ method: 'POST' }))).toContain("--data-raw ''");
    expect(describeSentRequest(base({ method: 'PATCH' }))).toContain("--data-raw ''");
    expect(describeSentRequest(base({ method: 'DELETE' }))).not.toContain('--data-raw');
  });

  it('describes multipart as -F fields, with files and per-part types', () => {
    const text = describeSentRequest(base({
      method: 'POST',
      body: { kind: 'multipart', fields: [{ key: 'a', value: '1' }, { key: 'doc', file: 'r.pdf', contentType: 'application/pdf' }, { key: 'j', value: '{}', contentType: 'application/json' }] },
    }));
    expect(commandOnly(text)).toContain('-F a=1');
    expect(commandOnly(text)).toContain("-F 'doc=@r.pdf;type=application/pdf'");
    expect(commandOnly(text)).toContain("-F 'j={};type=application/json'");
    expect(text).toContain('# Multipart: the boundary and Content-Type are set by the engine.');
  });

  it('points a file body at the file', () => {
    const text = describeSentRequest(base({ method: 'PUT', body: { kind: 'file', name: 'photo.png' } }));
    expect(commandOnly(text)).toContain('--data-binary @photo.png');
    expect(text).toContain('# Body: the contents of photo.png.');
  });

  it('does not print a large body inline', () => {
    const text = describeSentRequest(base({ method: 'POST', body: { kind: 'text', text: 'x'.repeat(20_000) } }));
    expect(commandOnly(text)).toContain('--data-binary @body.txt');
    expect(commandOnly(text)).not.toContain('xxxxx');
    expect(text).toContain('# Body: 19.5 KB, not printed.');
  });

  it('quotes a single quote in a body so the command stays runnable', () => {
    expect(describeSentRequest(base({ method: 'POST', body: { kind: 'text', text: "it's" } }))).toContain("--data-raw 'it'\\''s'");
  });
});

describe('describeSentRequest — curl engine', () => {
  const groups = [['-q'], ['--silent'], ['--proto', '=http,https'], ['--compressed'], ['-L'], ['--max-redirs', '5'], ['-H', 'Cookie: sid=1'], ['--data-binary', '@-'], ['--url', 'https://api.test/x']];

  it("prints Rust's own options, with the body in place of the stdin marker", () => {
    const text = describeSentRequest(base({ engine: 'curl', method: 'POST', body: { kind: 'text', text: '{"a":1}' } }), groups);
    expect(commandOnly(text)).toBe([
      'curl -q --silent --proto =http,https --compressed -L --max-redirs 5 \\',
      "  -H 'Cookie: sid=1' \\",
      "  --data-binary '{\"a\":1}' \\",
      '  --url https://api.test/x',
    ].join('\n'));
    expect(text).toMatch(/^# curl engine\./);
  });

  it('shows a bodyless POST as an empty body, as curl sends it', () => {
    const text = describeSentRequest(base({ engine: 'curl', method: 'POST' }), groups);
    expect(commandOnly(text)).toContain("--data-binary ''");
  });

  it('swaps the stdin marker for -F fields on multipart', () => {
    const text = describeSentRequest(base({ engine: 'curl', method: 'POST', body: { kind: 'multipart', fields: [{ key: 'a', value: '1' }] } }), groups);
    expect(commandOnly(text)).toContain('-F a=1');
    expect(commandOnly(text)).not.toContain('@-');
  });

  it('falls back to the built command when Rust could not be asked', () => {
    const text = describeSentRequest(base({ engine: 'curl', headers: [['A', '1']] }), null);
    expect(commandOnly(text)).toContain("-H 'A: 1'");
  });
});

describe('commandOnly', () => {
  it('drops the # notes and keeps the command', () => {
    expect(commandOnly('# note\ncurl --url x')).toBe('curl --url x');
  });
});
