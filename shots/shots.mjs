// Serves a built copy of the app next to a small demo API, photographs the
// work area in several situations and checks how it behaves. All data here is
// made up.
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
const product = (i) => ({ id: i, name: ['Ceramic mug', 'Desk lamp', 'Notebook', 'Pencil case'][i % 4], price: 9.5 + i, tags: ['demo', i % 2 ? 'office' : 'kitchen'] });
http.createServer((req, res) => {
  for (const h of ['origin', 'headers', 'methods']) res.setHeader(`access-control-allow-${h}`, '*');
  res.setHeader('access-control-expose-headers', '*');
  if (req.method === 'OPTIONS') return res.writeHead(204).end();
  res.writeHead(200, { 'content-type': 'application/json' });
  setTimeout(() => res.end(JSON.stringify({ total: 12, items: Array.from({ length: 12 }, (_, i) => product(i + 1)) })), 60);
}).listen(4999);

const order = '{"id":1024,"customer":{"name":"An Nguyen","city":"Da Nang"},"items":[{"sku":"MUG-01","qty":2,"price":12.5},{"sku":"LAMP-7","qty":1,"price":39}],"paid":true,"note":null}';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'user-42', name: 'Demo User', role: 'admin', iat: 1766000000, exp: 1997000000 })}.c2FtcGxlLXNpZ25hdHVyZS1vbmx5LWZvci1zY3JlZW5zaG90`;
const kv = (key, value) => ({ id: `${key}-${value}`, key, value, enabled: true });
const stub = (id, name, method, p, body) => ({ id, enabled: true, name, method, path: p, matchers: [], mode: 'static', status: 200, headers: [kv('Content-Type', 'application/json')], body, bodyType: 'json', fileName: '', script: '', delayMs: 0 });
const auth = (type) => ({ type, token: '', username: '', password: '', apiKey: { key: '', value: '', placement: 'header' }, oauth2: { grantType: 'client_credentials', tokenUrl: '', clientId: '', clientSecret: '', scope: '', username: '', password: '' } });
const request = (id, method, name, url, over = {}) => ({
  type: 'request', id, name, method, url, params: [], pathParams: [], headers: [], body: { mode: 'none', raw: '', form: [] }, auth: auth('inherit'),
  script: { req: '', res: '' }, assertions: [], tests: '', settings: { encodeUrl: true, followRedirects: true, maxRedirects: 5, timeout: 0, tags: [], verifyTls: true, transport: 'standard' }, ...over,
});
const collections = [{ id: 'shop', name: 'Shop API', auth: auth('none'), variables: [kv('baseUrl', 'http://localhost:4999')], items: [
  request('list', 'GET', 'List products', '{{baseUrl}}/products?page=1&limit=20', { params: [kv('page', '1'), kv('limit', '20')], headers: [kv('Accept', 'application/json')] }),
  request('create', 'POST', 'Create product', '{{baseUrl}}/products'), request('orders', 'GET', 'List orders', '{{baseUrl}}/orders'),
] }];
const text = 'user first name\nuser last name\ncreated at\nupdated at';
const state = {
  json: { 'json:input': order }, 'data-converter': { 'dataConverter:input': order },
  'text-transform': { 'textTransform:input': text, 'textTransform:mode': 'snakecase' },
  'text-counter': { 'textCounter:text': 'The quick brown fox jumps over the lazy dog.\nIt was not amused.' },
  regex: { 'regex:pattern': '(\\w+)@(\\w+)\\.com', 'regex:testString': 'Contact an@example.com or binh@sample.com.\nSupport: help@example.com' },
  'sql-formatter': { 'sql:input': 'select u.id, u.name, count(o.id) from users u left join orders o on o.user_id = u.id where u.active = 1 group by u.id, u.name' },
  base64: { 'codec:input': token },
  'cron-generator': { 'cron:expression': '*/15 9-18 * * 1-5' },
  'unix-time': { 'datetime:input': '1766400000' },
  'api-client': { 'apiclient:collections': collections, 'apiclient:openTabs': ['list', 'create'], 'apiclient:activeRequest': 'list' },
  'mock-server': { 'mockServer:config': { stubs: [stub('a', 'List users', 'GET', '/users', '{\n  "users": []\n}'), stub('b', 'Create user', 'POST', '/users', '{\n  "id": 1\n}')], host: '127.0.0.1', port: 8787, notFoundStatus: 404, notFoundBody: 'Not found', notFoundContentType: 'text/plain' } },
};
const ON = ['regex', 'sql-formatter', 'markdown', 'deduplicate', 'color-picker', 'network', 'diff', 'lucky-wheel', 'text-editor'];
const seed = ({ tabs = [], panes, layout, focus = 0, theme = 'light', extra = {}, zoomed = false, sizes = {} }) => {
  const data = {
    'devtool-onboarding-completed': 'true', 'devtool-theme': theme, 'devtool-theme-shadow': theme, 'devtool-locale': 'vi',
    'devtool-features': JSON.stringify(Object.fromEntries(ON.map((id) => [id, true]))),
    'devtool-workspaces': JSON.stringify({ workspaces: [{ id: 'w1', name: 'Debug API', toolIds: tabs, activeToolId: (panes ?? tabs)[focus] ?? null }], activeId: 'w1' }),
  };
  for (const [id, keys] of Object.entries(state)) for (const [k, v] of Object.entries(keys)) data[`devtool:${id}:${k}`] = JSON.stringify(v);
  for (const [k, v] of Object.entries(extra)) data[k] = JSON.stringify(v);
  if (panes) {
    data['devtool-split-view'] = JSON.stringify({ right: panes[1], ratio: 50 });
    data['devtool-pane-layouts'] = JSON.stringify({ w1: { layout, panes, focus, zoomed, sizes } });
  }
  return data;
};
const PATHS = { json: '/json', base64: '/base64?tab=jwt', 'api-client': '/api-client', 'unix-time': '/unix-time', 'mock-server': '/mock-server' };

const browser = await chromium.launch({ channel: 'chrome' });
const problems = [];
const note = (...a) => console.log(version, ...a);
const open = async (o) => {
  const context = await browser.newContext({ viewport: { width: o.width ?? 1360, height: o.height ?? 820 }, colorScheme: o.theme ?? 'light', timezoneId: 'Asia/Ho_Chi_Minh' });
  await context.addInitScript((data) => { if (!localStorage.getItem('seeded')) { for (const [k, v] of Object.entries(data)) localStorage.setItem(k, v); localStorage.setItem('seeded', '1'); } }, seed(o));
  const page = await context.newPage();
  page.on('pageerror', (e) => { problems.push(o.name); note(o.name, 'PAGE ERROR', e.message); });
  page.setDefaultTimeout(5000);
  await page.goto(`http://localhost:4173${o.url}`);
  await page.waitForTimeout(o.wait ?? 1500);
  return { page, context };
};
const overflow = (page) => page.evaluate(() => {
  const names = new Set();
  for (const section of document.querySelectorAll('main section')) {
    const edge = section.getBoundingClientRect();
    if (!edge.width) continue;
    for (const el of section.querySelectorAll('*')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !el.checkVisibility() || r.right <= edge.right + 1) continue;
      let inside = false;
      for (let a = el.parentElement; a && a !== section; a = a.parentElement) {
        const ox = getComputedStyle(a).overflowX;
        if (['auto', 'scroll'].includes(ox) && a.getBoundingClientRect().right <= edge.right + 1) { inside = true; break; }
      }
      if (!inside) names.add(`${section.getAttribute('aria-label')}: <${el.tagName.toLowerCase()}> ${(el.textContent ?? '').trim().slice(0, 30)}`);
    }
  }
  return [...names].slice(0, 6);
});
const shoot = async (o) => {
  let s;
  try {
    s = await open(o);
    if (o.run) await o.run(s.page);
    await s.page.waitForTimeout(500);
  } catch (e) { problems.push(o.name); note(o.name, 'FAILED', e.message.split('\n')[0]); }
  if (!s) return;
  await s.page.screenshot({ path: path.join(out, `${o.name}.png`) });
  const over = await overflow(s.page).catch(() => []);
  if (over.length) note(o.name, 'OVERFLOW', JSON.stringify(over));
  await s.context.close();
};

const send = async (page) => { await page.keyboard.press('Control+Enter'); await page.getByText('200 OK').first().waitFor(); };
const after = version !== 'before';
const btn = (page, name) => page.getByRole('button', { name, exact: true });
const two = ['json', 'base64'];
const scenes = [
  { name: '01-two-half-screen', width: 760, height: 900, url: '/json', tabs: two, panes: two, layout: 'cols' },
  { name: '02-two-wide', url: '/json', tabs: two, panes: two, layout: 'cols' },
  { name: '03-api-json-jwt', width: 1680, height: 980, url: '/api-client', tabs: ['api-client', 'json', 'base64'], panes: ['api-client', 'json', 'base64'], layout: 'main', run: send },
  { name: '04-four', width: 1920, height: 1080, url: '/json', tabs: ['json', 'base64', 'unix-time', 'regex'], panes: ['json', 'base64', 'unix-time', 'regex'], layout: 'grid' },
  { name: '05-short', width: 1200, height: 420, url: '/json', tabs: two, panes: two, layout: 'rows' },
  { name: '06-tiny', width: 640, height: 420, url: '/json', tabs: two, panes: two, layout: 'cols' },
  { name: '07-portrait', width: 900, height: 1500, url: '/json', tabs: ['json', 'base64', 'unix-time'], panes: ['json', 'base64', 'unix-time'], layout: 'rows3' },
  { name: '10-response', url: '/api-client', tabs: ['api-client'], run: async (p) => { await send(p); if (after) await btn(p, 'Chỉ xem khung này').last().click(); } },
  { name: '11-encode-long', url: '/base64?tab=encode', tabs: ['base64'], run: async (p) => { if (after) await btn(p, 'Xếp trên dưới').click(); } },
  { name: '12-json-result', url: '/json', tabs: ['json'], run: async (p) => { if (after) await btn(p, 'Chỉ xem khung này').last().click(); } },
  { name: '13-json', url: '/json', tabs: ['json'] },
  { name: '14-counter-half', width: 700, height: 820, url: '/text-counter', tabs: ['text-counter'] },
  { name: '15-counter', url: '/text-counter', tabs: ['text-counter'] },
  { name: '16-test-data', url: '/generator', tabs: ['generator'], extra: { 'devtool:generator:generator:tab': 'fake' } },
  { name: '17-dedup', url: '/deduplicate', tabs: ['deduplicate'], run: async (p) => { await p.locator('textarea').first().fill('a\nb\na\nc\nb'); await p.waitForTimeout(500); if (after) await btn(p, 'Xếp trên dưới').click(); } },
  { name: '18-mock', url: '/mock-server', tabs: ['mock-server'], run: async (p) => { if (after) await btn(p, 'Xếp trên dưới').click(); } },
  { name: '08-api-narrow', width: 1360, height: 820, url: '/api-client', tabs: ['api-client', 'json'], panes: ['api-client', 'json'], layout: 'cols', run: send },
  { name: '19-markdown', url: '/markdown', tabs: ['markdown'], run: async (p) => { if (after) await btn(p, 'Chỉ xem khung này').last().click(); } },
  ...(after ? [
    { name: '20-menu', url: '/json', tabs: two, panes: two, layout: 'cols', run: async (p) => { await btn(p, 'Chọn cách chia khung').click(); } },
    { name: '21-empty', url: '/json', tabs: ['json'], panes: ['json', null, null], layout: 'main' },
    { name: '22-drag', url: '/json', tabs: ['json', 'base64'], run: async (p) => {
      const b = await p.locator('[data-tab-id="base64"]').boundingBox();
      await p.mouse.move(b.x + 40, b.y + 10); await p.mouse.down(); await p.mouse.move(1200, 500, { steps: 6 });
    } },
    { name: '23-zoom', url: '/json', tabs: ['json', 'base64', 'unix-time'], panes: ['json', 'base64', 'unix-time'], layout: 'main', zoomed: true },
    { name: '24-pick', width: 1680, height: 980, url: '/json', tabs: ['json', 'base64', 'unix-time'], panes: ['json', 'base64'], layout: 'cols', run: async (p) => { await p.getByRole('button', { name: /đổi tool ở khung này/ }).first().click(); } },
    { name: '25-palette', url: '/json', tabs: two, run: async (p) => { await p.keyboard.press('Control+k'); await p.waitForTimeout(300); await p.keyboard.type('chia khung'); } },
    { name: '26-dark', width: 1680, height: 980, theme: 'dark', url: '/api-client', tabs: ['api-client', 'json', 'base64'], panes: ['api-client', 'json', 'base64'], layout: 'main', run: send },
    { name: '28-tight-menu', width: 700, height: 860, url: '/json', tabs: ['json', 'base64', 'unix-time'], panes: ['json', 'base64', 'unix-time'], layout: 'cols3', run: async (p) => { await btn(p, 'Chọn cách chia khung').click(); } },
    { name: '29-editor', url: '/text-editor', tabs: ['text-editor'], run: async (p) => { await p.keyboard.press('Control+b'); } },
    { name: '27-tab-menu', url: '/json', tabs: two, run: async (p) => { await p.locator('[data-tab-id="base64"]').click({ button: 'right' }); } },
  ] : []),
];

// ── Behaviour, on the new version only ─────────────────────────────────────
const check = (name, ok, detail = '') => { if (!ok) problems.push(name); note(ok ? 'PASS' : 'FAIL', name, detail); };
const boxes = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-pane-slot]')].filter((e) => e.checkVisibility()).map((e) => { const r = e.getBoundingClientRect(); return [e.dataset.paneSlot, [e.getAttribute('aria-label'), Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]]; })));
const behave = async () => {
  {
    const { page, context } = await open({ name: 'drag', url: '/json', tabs: ['json', 'base64', 'unix-time'], panes: ['json', 'base64', 'unix-time'], layout: 'main' });
    const b0 = await boxes(page);
    const x = b0[1][1];
    await page.mouse.move(x, 600); await page.mouse.down(); await page.mouse.move(x - 250, 600, { steps: 8 }); await page.mouse.up();
    const b1 = await boxes(page);
    check('divider between columns follows the pointer', Math.abs(b1[1][1] - (x - 250)) <= 2, `${x} -> ${b1[1][1]}`);
    const y = b1[2][2];
    await page.mouse.move(b1[2][1] + 100, y); await page.mouse.down(); await page.mouse.move(b1[2][1] + 100, y + 90, { steps: 5 }); await page.mouse.up();
    const b2 = await boxes(page);
    check('divider between rows follows the pointer', Math.abs(b2[2][2] - (y + 90)) <= 2, `${y} -> ${b2[2][2]}`);
    await page.setViewportSize({ width: 700, height: 820 }); await page.waitForTimeout(400);
    const small = await boxes(page);
    await page.setViewportSize({ width: 1360, height: 820 }); await page.waitForTimeout(400);
    const back = await boxes(page);
    check('a small window rearranges, a large one restores the sizes', JSON.stringify(back) === JSON.stringify(b2), JSON.stringify(small));
    await page.goto('http://localhost:4173/'); await page.waitForTimeout(1500);
    check('a restart at / reopens the same panes and sizes', JSON.stringify(await boxes(page)) === JSON.stringify(b2), page.url());
    const errs = await overflow(page); note('overflow after restart', JSON.stringify(errs));
    await context.close();
  }
  {
    const { page, context } = await open({ name: 'drop', url: '/json', tabs: ['json', 'base64'] });
    const t = await page.locator('[data-tab-id="base64"]').boundingBox();
    const drop = async (px, py) => { await page.mouse.move(t.x + 40, t.y + 10); await page.mouse.down(); await page.mouse.move(px, py, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(500); };
    await drop(800, 780);
    const b = await boxes(page);
    check('a tab dropped at the bottom opens below', b[0]?.[0] === 'JSON Formatter' && b[1]?.[2] > b[0][2] + 100, JSON.stringify(b));
    await page.keyboard.press('F6');
    check('F6 moves the focus', page.url().includes('/json'), page.url());
    await page.keyboard.press('Control+Shift+Backslash'); await page.waitForTimeout(300);
    check('Ctrl+Shift+\\ shows one pane', Object.keys(await boxes(page)).length === 1);
    await page.keyboard.press('Control+Shift+Backslash'); await page.waitForTimeout(200);
    await page.keyboard.press('Control+Backslash'); await page.waitForTimeout(200);
    const one = Object.keys(await boxes(page)).length;
    await page.keyboard.press('Control+Backslash'); await page.waitForTimeout(200);
    check('Ctrl+\\ closes and brings back the layout', one === 1 && JSON.stringify(Object.values(await boxes(page)).map((v) => v[0])) === JSON.stringify(Object.values(b).map((v) => v[0])));
    await context.close();
  }
  {
    const { page, context } = await open({ name: 'tool-split', url: '/data-converter', tabs: ['data-converter'] });
    const sep = page.getByRole('separator').first();
    const s0 = await sep.boundingBox();
    await page.mouse.move(s0.x, 500); await page.mouse.down(); await page.mouse.move(s0.x - 200, 500, { steps: 6 }); await page.mouse.up();
    const s1 = await sep.boundingBox();
    check('a tool divider follows the pointer', Math.abs(s1.x - (s0.x - 200)) <= 3, `${s0.x} -> ${s1.x}`);
    await page.setViewportSize({ width: 820, height: 820 }); await page.waitForTimeout(300);
    await page.setViewportSize({ width: 1360, height: 820 }); await page.waitForTimeout(300);
    check('a tool size survives a small window', Math.abs((await sep.boundingBox()).x - s1.x) <= 2);
    await context.close();
  }
  {
    const { page, context } = await open({ name: 'solo', url: '/api-client', tabs: ['api-client'] });
    await send(page);
    await btn(page, 'Chỉ xem khung này').last().click(); await page.waitForTimeout(200);
    check('the response fills the API Client', (await page.getByRole('separator').count()) === 0);
    await page.locator('main').getByText('Create product').first().click(); await page.waitForTimeout(300);
    check('a request not sent yet shows its editor', (await page.getByRole('separator').count()) > 0);
    await page.screenshot({ path: path.join(out, 'x-unsent.png') });
    await context.close();
  }
  {
    const { page, context } = await open({ name: 'close-all', url: '/json', tabs: ['json', 'base64', 'unix-time'], panes: ['json', 'base64', 'unix-time'], layout: 'main' });
    await page.getByRole('button', { name: /^Đóng Encode.*ở khung này/ }).click(); await page.waitForTimeout(200);
    const left = Object.values(await boxes(page)).map((v) => v[0]);
    check('closing a pane keeps the others', JSON.stringify(left) === JSON.stringify(['JSON Formatter', 'Date / Time']), JSON.stringify(left));
    await page.getByText('Cài đặt').first().click(); await page.waitForTimeout(500);
    const hidden = Object.keys(await boxes(page)).length;
    await page.locator('[data-tab-id="unix-time"]').click(); await page.waitForTimeout(400);
    check('Settings covers the panes and gives them back', hidden === 0 && Object.keys(await boxes(page)).length === 2);
    await context.close();
  }
  // Every tool in a narrow pane and in a short one.
  const all = ['json', 'text-transform', 'text-counter', 'regex', 'sql-formatter', 'markdown', 'data-converter', 'deduplicate', 'base64', 'cron-generator', 'unix-time', 'qrcode', 'color-picker', 'generator', 'network', 'mock-server', 'task-tracker', '2fa', 'diff', 'lucky-wheel', 'text-editor', 'api-client'];
  const url = { json: '/json', 'cron-generator': '/' };
  const queue = all.flatMap((id) => [[id, 'narrow', 1100, 820, 'cols3'], [id, 'short', 1000, 520, 'rows']]);
  await Promise.all([1, 2, 3, 4].map(async () => {
    while (queue.length) {
      const [id, kind, width, height, layout] = queue.shift();
      const rest = ['json', 'base64', 'regex'].filter((x) => x !== id);
      const panes = [id, ...rest].slice(0, layout === 'cols3' ? 3 : 2);
      const name = `pane-${kind}-${id}`;
      await shoot({ name, width, height, url: url[id] ?? `/${id}`, tabs: panes, panes, layout, wait: 1100 });
    }
  }));
};

// A long response fills the API Client; a request not sent yet shows its editor.
const queue = [...scenes];
await Promise.all([1, 2, 3, 4].map(async () => { while (queue.length) await shoot(queue.shift()); }));
if (after) await behave().catch((e) => { problems.push('behave'); note('behave FAILED', e.message); });
await browser.close();
note('done, problems:', JSON.stringify(problems));
process.exit(0);
