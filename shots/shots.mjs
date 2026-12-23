// Serves a built copy of the app and photographs each tool in Chrome.
// All data here is made up.
import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const [dist, out, version] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json', '.wasm': 'application/wasm' };
http.createServer((req, res) => {
  let file = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html');
  res.setHeader('content-type', TYPES[path.extname(file)] ?? 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
}).listen(4173);

const order = '{"id":1024,"customer":{"name":"An Nguyen","city":"Da Nang"},"items":[{"sku":"MUG-01","qty":2,"price":12.5},{"sku":"LAMP-7","qty":1,"price":39}],"paid":true,"note":null}';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'user-42', name: 'Demo User', role: 'admin', iat: 1766000000, exp: 1997000000 })}.c2FtcGxlLXNpZ25hdHVyZS1vbmx5LWZvci1zY3JlZW5zaG90`;
const H = 3600_000, day = new Date(); day.setHours(9, 0, 0, 0); const d0 = day.getTime();
const kv = (key, value) => ({ id: key, key, value, enabled: true });
const stub = (id, name, method, p, body) => ({ id, enabled: true, name, method, path: p, matchers: [], mode: 'static', status: 200, headers: [kv('Content-Type', 'application/json')], body, bodyType: 'json', fileName: '', script: '', delayMs: 0 });
const entry = (id, description, projectId, start, end) => ({ id, description, projectId, taskId: null, tagIds: [], start, end, source: 'manual' });

const state = {
  'text-transform': { 'textTransform:input': 'user first name\nuser last name\ncreated at', 'textTransform:mode': 'snakecase' },
  'text-counter': { 'textCounter:text': 'The quick brown fox jumps over the lazy dog.\nIt was not amused.' },
  json: { 'json:input': order },
  regex: { 'regex:pattern': '(\\w+)@(\\w+)\\.com', 'regex:testString': 'Contact an@example.com or binh@sample.com.\nSupport: help@example.com' },
  'sql-formatter': { 'sql:input': 'select u.id, u.name, count(o.id) from users u left join orders o on o.user_id = u.id where u.active = 1 group by u.id, u.name order by 3 desc' },
  'data-converter': { 'dataConverter:input': order },
  base64: { 'codec:input': 'Xin chào DevTool', 'hash:hashInput': 'hello' },
  'cron-generator': { 'cron:expression': '*/15 9-18 * * 1-5', 'cron:fields': { seconds: '0', minute: '*/15', hour: '9-18', dayOfMonth: '*', month: '*', dayOfWeek: '1-5', year: '' } },
  'unix-time': { 'datetime:input': '1766400000', 'datetime:inputTz': 'UTC', 'datetime:outputTz': 'Asia/Tokyo', 'datetime:diffA': '2026-01-01T00:00:00', 'datetime:diffB': '2026-12-22T09:30:00' },
  qrcode: { 'qrcode:text': 'https://example.com/hello' },
  'mock-server': { 'mockServer:config': { stubs: [stub('a', 'List users', 'GET', '/users', '{\n  "users": []\n}'), stub('b', 'Create user', 'POST', '/users', '{\n  "id": 1\n}'), stub('c', 'Delete user', 'DELETE', '/users/:id', '{}')], host: '127.0.0.1', port: 8787, notFoundStatus: 404, notFoundBody: 'Not found', notFoundContentType: 'text/plain' } },
  'task-tracker': {
    'clockify:projects': [{ id: 'p1', name: 'Website', color: '#0ea5e9', archived: false, createdAt: d0 }, { id: 'p2', name: 'Mobile app', color: '#f59e0b', archived: false, createdAt: d0 }],
    'clockify:entries': [entry('e1', 'Fix login form', 'p1', d0 - 48 * H, d0 - 46 * H), entry('e2', 'Review designs', 'p2', d0 - 24 * H, d0 - 23 * H), entry('e3', 'Fix login form', 'p1', d0 - 22 * H, d0 - 20.5 * H)],
  },
};

const scenes = [
  ['json', '/json'], ['json-empty', '/json', { empty: true }], ['text-transform', '/text-transform'], ['text-counter', '/text-counter'],
  ['regex', '/regex'], ['sql', '/sql-formatter'], ['markdown', '/markdown'], ['data-converter', '/data-converter'], ['deduplicate', '/deduplicate'],
  ['encode', '/base64?tab=encode'], ['hash', '/base64?tab=hash'], ['encrypt', '/base64?tab=encrypt'],
  ['jwt', '/base64?tab=jwt', { run: async (p) => { await p.locator('textarea').first().fill(jwt); } }],
  ['keys', '/base64?tab=keys'], ['checksum', '/base64?tab=checksum'], ['password', '/base64?tab=password'], ['image', '/base64?tab=image'], ['pipeline', '/base64?tab=pipeline'],
  ['cron', '/'], ['datetime', '/unix-time'], ['qr', '/qrcode'], ['color', '/color-picker'],
  ['generator', '/generator'], ['test-data', '/generator', { extra: { generator: { 'generator:tab': 'fake' } } }],
  ['network', '/network'], ['mock-server', '/mock-server'], ['claude-manager', '/claude-manager'], ['time-tracker', '/task-tracker'],
  ['2fa', '/2fa', { run: async (p) => {
    await p.getByRole('button', { name: 'Thêm tài khoản đầu tiên' }).click();
    await p.getByPlaceholder('VD: GitHub, AWS, Google').fill('Demo');
    await p.getByPlaceholder('VD: github.com').fill('example.com');
    await p.getByPlaceholder('JBSWY3DPEHPK3PXP').fill('JBSWY3DPEHPK3PXP');
    await p.getByRole('button', { name: 'Thêm tài khoản', exact: true }).last().click();
  } }],
  ['diff', '/diff'], ['lucky-wheel', '/lucky-wheel'], ['text-editor', '/text-editor'], ['api-client', '/api-client'],
  ['json-search', '/json', { run: async (p) => { await p.getByPlaceholder(/Tìm theo key/).fill('sku'); await p.waitForTimeout(400); } }],
  ['tracker-running', '/task-tracker', { run: async (p) => { await p.getByRole('button', { name: /Tìm việc|Tìm task|Tìm/ }).last().click().catch(() => {}); await p.waitForTimeout(500); } }],
  ['json-empty-paste', '/json', { empty: true }],
  ['json-cleared', '/json', { run: async (p) => { await p.getByRole('button', { name: 'Xoá', exact: true }).first().click(); await p.waitForTimeout(400); } }],
  ['regex-presets', '/regex', { run: async (p) => { await p.getByRole('button', { name: /Mẫu có sẵn/ }).click(); await p.waitForTimeout(500); } }],
  ['diff-hint', '/diff', { run: async (p) => { await p.locator('textarea, .cm-content').first().click(); await p.keyboard.type('one two'); await p.getByRole('button', { name: /Đảo|Đổi/ }).first().hover(); await p.waitForTimeout(900); } }],
  ['mock-menu', '/mock-server', { run: async (p) => { await p.getByRole('button', { name: 'Nhân bản, xoá' }).first().click(); await p.waitForTimeout(500); } }],
  ['data-narrow', '/data-converter', { width: 700 }], ['encode-narrow', '/base64?tab=encode', { width: 700 }], ['regex-narrow', '/regex', { width: 700 }], ['generator-narrow', '/generator', { width: 700 }], ['2fa-empty', '/2fa'],
  ['data-dark', '/data-converter', { theme: 'dark' }], ['qr-dark', '/qrcode', { theme: 'dark' }],
  ['json-dark', '/json', { theme: 'dark' }], ['cron-dark', '/', { theme: 'dark' }], ['hash-dark', '/base64?tab=hash', { theme: 'dark' }],
  ['json-narrow', '/json', { width: 700 }], ['cron-narrow', '/', { width: 700 }], ['datetime-narrow', '/unix-time', { width: 700 }], ['test-data-narrow', '/generator', { width: 700, extra: { generator: { 'generator:tab': 'fake' } } }], ['time-tracker-narrow', '/task-tracker', { width: 700 }], ['mock-server-narrow', '/mock-server', { width: 700 }],
];

const seed = (theme, empty, extra) => {
  const data = { 'devtool-onboarding-completed': 'true', 'devtool-theme': theme, 'devtool-theme-shadow': theme, 'devtool-locale': 'vi', 'devtool-features': JSON.stringify(Object.fromEntries(['regex', 'sql-formatter', 'markdown', 'deduplicate', 'color-picker', 'network', 'diff', 'lucky-wheel', 'text-editor'].map((id) => [id, true]))) };
  if (!empty) for (const [id, keys] of Object.entries(state)) for (const [k, v] of Object.entries(keys)) data[`devtool:${id}:${k}`] = JSON.stringify(v);
  for (const [id, keys] of Object.entries(extra ?? {})) for (const [k, v] of Object.entries(keys)) data[`devtool:${id}:${k}`] = JSON.stringify(v);
  return data;
};

const browser = await chromium.launch({ channel: 'chrome' });
const shoot = async ([name, url, o = {}]) => {
  const context = await browser.newContext({ viewport: { width: o.width ?? 1360, height: 820 }, colorScheme: o.theme ?? 'light', timezoneId: 'Asia/Ho_Chi_Minh' });
  await context.addInitScript((data) => { if (!localStorage.getItem('seeded')) { for (const [k, v] of Object.entries(data)) localStorage.setItem(k, v); localStorage.setItem('seeded', '1'); } }, seed(o.theme ?? 'light', o.empty, o.extra));
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log(version, name, 'PAGE ERROR', e.message));
  page.setDefaultTimeout(5000);
  try {
    await page.goto(`http://localhost:4173${url}`);
    await page.waitForTimeout(1800);
    if (o.run) await o.run(page);
    await page.waitForTimeout(500);
  } catch (e) { console.log(version, name, 'FAILED', e.message.split('\n')[0]); }
  await page.screenshot({ path: path.join(out, `${name}.png`) });
  // Anything wider than the window that is not inside a sideways scroller.
  const over = await page.evaluate(() => [...document.querySelectorAll('main *, [class*="@container"] *')].filter((el) => {
    if (!el.checkVisibility() || el.getBoundingClientRect().right <= innerWidth + 1) return false;
    for (let a = el.parentElement; a; a = a.parentElement) if (['auto', 'scroll', 'hidden'].includes(getComputedStyle(a).overflowX) && a.getBoundingClientRect().right <= innerWidth + 1) return false;
    return true;
  }).length);
  if (over) console.log(version, name, 'OVERFLOW', over);
  await context.close();
};
// Motion, slowed down four times and taken frame by frame.
const film = async (name, url, clip, press) => {
  if (version !== 'after') return;
  const context = await browser.newContext({ viewport: { width: 1360, height: 820 }, timezoneId: 'Asia/Ho_Chi_Minh' });
  await context.addInitScript((data) => { if (!localStorage.getItem('seeded')) { for (const [k, v] of Object.entries(data)) localStorage.setItem(k, v); localStorage.setItem('seeded', '1'); } }, seed('light'));
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  try {
    await page.goto(`http://localhost:4173${url}`);
    await page.waitForTimeout(1800);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Animation.enable');
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.25 });
    let n = 0;
    const frame = async () => page.screenshot({ clip, path: path.join(out, `film-${name}-${String(n++).padStart(2, '0')}.png`) });
    for (const step of press) { await frame(); await step(page); for (let i = 0; i < 18; i++) await frame(); }
  } catch (e) { console.log(version, name, 'FAILED', e.message.split('\n')[0]); }
  await context.close();
};
const top = { x: 224, y: 48, width: 1136, height: 330 };
const by = (name) => (p) => p.getByRole('button', { name }).first().click();
await film('swap', '/data-converter', top, [by(/Đổi chiều|Đảo/), by(/Đổi chiều|Đảo/)]);
await film('undo', '/json', top, [by('Xoá'), by('Hoàn tác')]);
await film('generate', '/generator', top, [by('Tạo'), by('Tạo')]);
await film('format', '/sql-formatter', top, [by('Định dạng')]);
const queue = process.env.FILM ? [] : [...scenes];
await Promise.all([1, 2, 3, 4].map(async () => { while (queue.length) await shoot(queue.shift()); }));
await browser.close();
console.log(version, 'done');
process.exit(0);
