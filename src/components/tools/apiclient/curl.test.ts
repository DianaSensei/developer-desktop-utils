import { describe, expect, it } from 'vitest';
import { hasSessionCredentials, looksLikeCmdFormat, parseCurl } from './curl';

describe('parseCurl', () => {
  it('parses method, url, headers, and a raw JSON body', () => {
    const req = parseCurl(
      "curl -X POST 'https://api.example.com/login' \\\n" +
      "  -H 'Content-Type: application/json' \\\n" +
      "  -H 'X-Trace: abc' \\\n" +
      "  -d '{\"user\":\"me\"}'",
    );
    expect(req.method).toBe('POST');
    expect(req.url).toBe('https://api.example.com/login');
    expect(req.headers.map((h) => [h.key, h.value])).toEqual([
      ['Content-Type', 'application/json'],
      ['X-Trace', 'abc'],
    ]);
    expect(req.body).toEqual({ mode: 'json', raw: '{"user":"me"}', form: [] });
  });

  it('parses -u/--user into basic auth and strips a redundant Authorization header', () => {
    const req = parseCurl("curl -u alice:s3cret 'https://api.example.com/x' -H 'Authorization: Bearer old'");
    expect(req.auth).toMatchObject({ type: 'basic', username: 'alice', password: 's3cret' });
    expect(req.headers.some((h) => h.key.toLowerCase() === 'authorization')).toBe(false);
  });

  it('parses -b/--cookie into a Cookie header', () => {
    const req = parseCurl("curl 'https://api.example.com/x' -b 'session=abc123'");
    expect(req.headers).toEqual([expect.objectContaining({ key: 'Cookie', value: 'session=abc123' })]);
  });

  // curl's own default: -d/--data with no explicit Content-Type header still
  // sends application/x-www-form-urlencoded, so a bare `-d 'a=1'` is a form
  // body even though nothing in the command says so.
  it('treats a bare -d body with no Content-Type header as urlencoded', () => {
    const req = parseCurl("curl -X POST 'https://api.example.com/x' -d 'ushiw=jwj'");
    expect(req.body).toEqual({ mode: 'urlencoded', raw: '', form: [expect.objectContaining({ key: 'ushiw', value: 'jwj' })] });
  });

  it('treats a bare multi-field -d body as urlencoded and merges it with a following -d', () => {
    const req = parseCurl("curl -X POST 'https://api.example.com/x' -d 'a=1' -d 'b=2'");
    expect(req.body).toEqual({
      mode: 'urlencoded',
      raw: '',
      form: [expect.objectContaining({ key: 'a', value: '1' }), expect.objectContaining({ key: 'b', value: '2' })],
    });
  });

  it('still treats a bare -d JSON body as json, not urlencoded', () => {
    const req = parseCurl("curl -X POST 'https://api.example.com/x' -d '{\"a\":1}'");
    expect(req.body).toEqual({ mode: 'json', raw: '{"a":1}', form: [] });
  });

  it('still treats a bare -d body with no "=" as plain text', () => {
    const req = parseCurl("curl -X POST 'https://api.example.com/x' -d 'not a form body'");
    expect(req.body).toEqual({ mode: 'text', raw: 'not a form body', form: [] });
  });

  it('an explicit non-form Content-Type header overrides the urlencoded default', () => {
    const req = parseCurl("curl -X POST 'https://api.example.com/x' -H 'Content-Type: text/plain' -d 'ushiw=jwj'");
    expect(req.body).toEqual({ mode: 'text', raw: 'ushiw=jwj', form: [] });
  });

  // The exact command from the bug report: a typo'd --data-urlendcode (missing
  // the 'e') is an unknown flag to curl (and to our parser) and its argument is
  // dropped, same as real curl would refuse it — only the plain -d survives.
  it("drops an unrecognized flag's argument (e.g. a typo'd --data-urlendcode) and still form-decodes the surviving -d", () => {
    const req = parseCurl("curl -X POST 'https://api.example.com/x' --data-urlendcode 'avd=aj' -d 'ushiw=jwj'");
    expect(req.body).toEqual({ mode: 'urlencoded', raw: '', form: [expect.objectContaining({ key: 'ushiw', value: 'jwj' })] });
  });
});

describe('looksLikeCmdFormat', () => {
  it('flags a caret line continuation (Windows cmd.exe)', () => {
    const cmd = 'curl "https://api.example.com" ^\n  -H "Content-Type: application/json"';
    expect(looksLikeCmdFormat(cmd)).toBe(true);
  });

  it('does not flag a bash backslash continuation', () => {
    const bash = "curl 'https://api.example.com' \\\n  -H 'Content-Type: application/json'";
    expect(looksLikeCmdFormat(bash)).toBe(false);
  });

  it('does not flag a single-line command with no continuation at all', () => {
    expect(looksLikeCmdFormat("curl 'https://api.example.com' -H 'Accept: */*'")).toBe(false);
  });
});

describe('parseCurl — Windows cmd format', () => {
  // Shape of Chrome/Edge "Copy as cURL (cmd)", including the `More?` prompts a
  // terminal copy leaves behind and a body with caret-escaped quotes.
  const cmd = [
    'curl --url ^"https://api.example.com/v2/merchants/1/approve?language=vi^" ^',
    'More?   -H ^"Accept: application/json, text/plain, */*^" ^',
    'More?   -H ^"Authorization: Bearer a.b.c^" ^',
    'More?   -b ^"accessToken=abc.def^" ^',
    'More?   -H ^"Origin: https://api.example.com^" ^',
    'More?   -H ^"sec-ch-ua: ^\\^"Chromium^\\^";v=^\\^"158^\\^"^" ^',
    'More?   -H ^"User-Agent: Mozilla/5.0 ^(Windows NT 10.0; Win64; x64^) Chrome/158^" ^',
    'More?   --data-raw ^"^{^\\^"type^\\^":^\\^"LOCK^\\^",^\\^"messages^\\^":^[^\\^"a b^%^\\^"^],^\\^"n^\\^":50^}^"',
  ].join('\n');

  it('flags the format from a caret-escaped quote or a More? prompt alone', () => {
    expect(looksLikeCmdFormat('curl ^"https://a.test^"')).toBe(true);
    expect(looksLikeCmdFormat('More?   -H x')).toBe(true);
  });

  it('parses url, headers and cookie', () => {
    const req = parseCurl(cmd);
    expect(req.url).toBe('https://api.example.com/v2/merchants/1/approve?language=vi');
    const h = Object.fromEntries(req.headers.map((x) => [x.key, x.value]));
    expect(h['Accept']).toBe('application/json, text/plain, */*');
    expect(h['Authorization']).toBe('Bearer a.b.c');
    expect(h['Cookie']).toBe('accessToken=abc.def');
    expect(h['Origin']).toBe('https://api.example.com');
    expect(h['sec-ch-ua']).toBe('"Chromium";v="158"');
    expect(h['User-Agent']).toBe('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/158');
  });

  it('unescapes the JSON body', () => {
    const req = parseCurl(cmd);
    expect(req.method).toBe('POST');
    expect(JSON.parse(req.body.raw)).toEqual({ type: 'LOCK', messages: ['a b%'], n: 50 });
  });

  it('keeps backslashes in Windows paths and reads doubled quotes', () => {
    const req = parseCurl('curl ^"https://a.test^" ^\n  -H ^"X-Path: C:\\temp\\f^" ^\n  --data-raw "{""a"":1}"');
    expect(req.headers.find((h) => h.key === 'X-Path')?.value).toBe('C:\\temp\\f');
    expect(req.body.raw).toBe('{"a":1}');
  });
});

describe('hasSessionCredentials', () => {
  it('flags a Cookie header', () => {
    const req = parseCurl("curl 'https://api.example.com/x' -H 'Cookie: session=abc'");
    expect(hasSessionCredentials(req)).toBe(true);
  });

  it('flags an Authorization header', () => {
    const req = parseCurl("curl 'https://api.example.com/x' -H 'Authorization: Bearer abc.def.ghi'");
    expect(hasSessionCredentials(req)).toBe(true);
  });

  it('flags -u/--user basic auth', () => {
    const req = parseCurl("curl -u alice:s3cret 'https://api.example.com/x'");
    expect(hasSessionCredentials(req)).toBe(true);
  });

  it('does not flag a request with no credential headers', () => {
    const req = parseCurl("curl 'https://api.example.com/x' -H 'Accept: application/json'");
    expect(hasSessionCredentials(req)).toBe(false);
  });
});

describe('parseCurl — flags that used to swallow the URL', () => {
  it('-G puts the data in the query string and sends a GET', () => {
    // `-G` takes no argument, so it must not consume the URL.
    const r = parseCurl("curl -G https://api.test/x -d 'a=1' -d 'b=2'");
    expect(r.url).toBe('https://api.test/x?a=1&b=2');
    expect(r.method).toBe('GET');
    expect(r.body.mode).toBe('none');
  });

  it('-G merges into a query string the URL already has', () => {
    const r = parseCurl("curl -G 'https://api.test/x?page=1' --data-urlencode 'q=hello world'");
    expect(r.url).toBe('https://api.test/x?page=1&q=hello world');
  });

  it('an unknown boolean flag no longer consumes the URL', () => {
    const r = parseCurl('curl --some-future-flag https://api.test/x');
    expect(r.url).toBe('https://api.test/x');
  });

  it('an unknown flag still consumes an ordinary value', () => {
    const r = parseCurl('curl --max-time 30 https://api.test/x');
    expect(r.url).toBe('https://api.test/x');
  });

  it('an unknown flag never consumes the flag after it', () => {
    const r = parseCurl('curl --future -H "X-A: 1" https://api.test/x');
    expect(r.url).toBe('https://api.test/x');
    expect(r.headers.map((h) => [h.key, h.value])).toEqual([['X-A', '1']]);
  });
});

describe("parseCurl — ANSI-C quoting ($'…')", () => {
  it('resolves the escapes DevTools emits for a multi-line body', () => {
    // Chrome/Edge switch to $'…' as soon as the payload contains a newline,
    // and write it as the two characters backslash-n. String.raw keeps this
    // test's input as the parser really receives it.
    const r = parseCurl(String.raw`curl https://x.test --data-raw $'{\n  "a": 1\n}'`);
    expect(r.body.raw).toBe('{\n  "a": 1\n}');
    expect(r.body.mode).toBe('json');
  });

  it('resolves tabs and escaped quotes, and keeps an unknown escape literal', () => {
    const r = parseCurl(String.raw`curl https://x.test --data-raw $'a\tb \'q\' \z'`);
    expect(r.body.raw).toBe("a\tb 'q' z");
  });
});

describe('parseCurl — flags as people actually write them', () => {
  const form = (r: ReturnType<typeof parseCurl>) => r.body.form.map((f) => [f.key, f.value]);

  it('reads attached short options (-XPUT, -H\'…\', -uuser:pass)', () => {
    const r = parseCurl(`curl -XPUT https://x/a -H'Accept: text/plain' -uada:pw -d '{"a":1}'`);
    expect(r.method).toBe('PUT');
    expect(r.headers.map((h) => [h.key, h.value])).toEqual([['Accept', 'text/plain']]);
    expect(r.auth).toMatchObject({ type: 'basic', username: 'ada', password: 'pw' });
    expect(r.body).toMatchObject({ mode: 'json', raw: '{"a":1}' });
  });

  it('--json sends the data as JSON with POST', () => {
    const r = parseCurl(`curl --json '{"a":1}' https://x/a`);
    expect(r.method).toBe('POST');
    expect(r.url).toBe('https://x/a');
    expect(r.body).toMatchObject({ mode: 'json', raw: '{"a":1}' });
    expect(r.headers.map((h) => h.key)).toEqual(['Content-Type', 'Accept']);
  });

  it('-I is HEAD', () => {
    expect(parseCurl('curl -I https://x/a').method).toBe('HEAD');
  });

  it('-d and --data-urlencode together keep every field, in order', () => {
    const r = parseCurl(`curl https://x/token -d grant_type=password --data-urlencode 'password=p@ss w' -d scope=read`);
    expect(r.body.mode).toBe('urlencoded');
    expect(form(r)).toEqual([['grant_type', 'password'], ['password', 'p@ss w'], ['scope', 'read']]);
  });

  it('form data with a bare % or + is read the way a server reads it', () => {
    expect(form(parseCurl(`curl https://x/a -d 'discount=50%'`))).toEqual([['discount', '50%']]);
    expect(form(parseCurl(`curl https://x/a -d 'q=hello+world&x=%2B1'`))).toEqual([['q', 'hello world'], ['x', '+1']]);
  });
});
