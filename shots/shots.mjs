// Serves a built copy of the app next to a small demo API and takes pictures
// of the API Client in Chrome. All data here is made up.
import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { scenes } from './scenes.mjs';

const [dist, out, version] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json', '.wasm': 'application/wasm' };

const app = http.createServer((req, res) => {
  let file = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html');
  res.setHeader('content-type', TYPES[path.extname(file)] ?? 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
}).listen(4173);

const api = http.createServer((req, res) => {
  for (const [k, v] of Object.entries({ 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' })) res.setHeader(k, v);
  if (req.method === 'OPTIONS') return res.writeHead(204).end();
  res.writeHead(200, { 'content-type': 'application/json', 'x-request-id': 'demo-1', 'cache-control': 'no-store' });
  setTimeout(() => res.end(JSON.stringify({ total: 2, items: [{ id: 1, name: 'Ceramic mug', price: 12.5, tags: ['kitchen'] }, { id: 2, name: 'Desk lamp', price: 39, tags: ['office', 'light'] }] })), 60);
}).listen(4999);

const kv = (key, value, enabled = true) => ({ id: `${key}-${value}`, key, value, enabled });
const auth = (type, over = {}) => ({ type, token: '', username: '', password: '', apiKey: { key: '', value: '', placement: 'header' }, oauth2: { grantType: 'client_credentials', tokenUrl: '', clientId: '', clientSecret: '', scope: '', username: '', password: '' }, ...over });
const request = (id, method, name, url, over = {}) => ({
  type: 'request', id, name, method, url, params: [], pathParams: [], headers: [], body: { mode: 'none', raw: '', form: [] }, auth: auth('inherit'),
  script: { req: '', res: '' }, assertions: [], tests: '', settings: { encodeUrl: true, followRedirects: true, maxRedirects: 5, timeout: 0, tags: [], verifyTls: true, transport: 'standard' }, ...over,
});
const collections = [{
  id: 'shop', name: 'Shop API', auth: auth('bearer', { token: '{{token}}' }), variables: [kv('baseUrl', 'http://localhost:4999')],
  items: [
    { type: 'folder', id: 'products', name: 'Products', items: [
      request('list', 'GET', 'List products', '{{baseUrl}}/products?page=1&limit=20', {
        params: [kv('page', '1'), kv('limit', '20'), kv('sort', 'price', false)],
        headers: [kv('Accept', 'application/json'), kv('X-Trace', '{{traceId}}')],
        tests: "pm.test('Status code is 200', function () {\n  pm.response.to.have.status(200);\n});\n\npm.test('Has items', function () {\n  pm.expect(pm.response.json().items).to.not.be.empty;\n});",
      }),
      request('create', 'POST', 'Create product', '{{baseUrl}}/products', {
        headers: [kv('Content-Type', 'application/json')],
        body: { mode: 'json', raw: '{\n  "name": "Ceramic mug",\n  "price": 12.5\n}', form: [] },
        script: { req: "pm.environment.set('traceId', Date.now());", res: '' },
      }),
      request('delete', 'DELETE', 'Delete product', '{{baseUrl}}/products/:id'),
    ] },
    { type: 'folder', id: 'orders', name: 'Orders', collapsed: true, items: [request('orders-list', 'GET', 'List orders', '{{baseUrl}}/orders')] },
    request('login', 'POST', 'Login', '{{baseUrl}}/login'),
  ],
}];
const environments = [
  { id: 'dev', name: 'Development', collectionId: 'shop', variables: [kv('token', 'demo-token'), kv('traceId', 'abc-123')] },
  { id: 'prod', name: 'Production', collectionId: 'shop', variables: [kv('token', 'demo')] },
];
const seed = (theme, extra = {}) => {
  const p = 'devtool:api-client:apiclient:';
  return {
    'devtool-onboarding-completed': 'true', 'devtool-theme': theme, 'devtool-theme-shadow': theme, 'devtool-locale': 'en',
    [`${p}collections`]: JSON.stringify(collections), [`${p}environments`]: JSON.stringify(environments),
    [`${p}activeEnvByCollection`]: JSON.stringify({ shop: 'dev' }),
    [`${p}openTabs`]: JSON.stringify(['list', 'create', 'login']), [`${p}activeRequest`]: JSON.stringify('list'), ...extra,
  };
};

const browser = await chromium.launch({ channel: 'chrome' });
let failed = 0;
for (const s of scenes) {
  if (s.only && s.only !== version) continue;
  const context = await browser.newContext({ viewport: { width: s.width ?? 1360, height: s.height ?? 800 }, deviceScaleFactor: 1.5, colorScheme: s.theme ?? 'light' });
  await context.addInitScript((data) => { if (!localStorage.getItem('seeded')) { for (const [k, v] of Object.entries(data)) localStorage.setItem(k, v); localStorage.setItem('seeded', '1'); } }, seed(s.theme ?? 'light', s.storage));
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log(version, s.name, 'PAGE ERROR', e.message));
  page.setDefaultTimeout(4000);
  try {
    await page.goto('http://localhost:4173/api-client');
    await page.getByText('Shop API').first().waitFor({ timeout: 15000 });
    await page.waitForTimeout(500);
    await s.run(page, version);
    await page.waitForTimeout(500);
  } catch (e) { failed++; console.log(version, s.name, 'FAILED', e.message.split('\n')[0]); }
  await page.screenshot({ path: path.join(out, `${s.name}.png`) });
  console.log(version, s.name, 'done');
  await context.close();
}
await browser.close();
app.close(); api.close();
console.log(version, `${failed} scene(s) failed`);
process.exit(0);
