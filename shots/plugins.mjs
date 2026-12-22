// Runs the app's built window in Chrome with the real plugin bundles, and
// hands its service calls to the real sidecars, as service_host.rs does.
import { chromium } from 'playwright-core';
import { spawn, execSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const [root, out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const dist = path.join(root, 'app/dist');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json', '.wasm': 'application/wasm' };
const web = http.createServer((req, res) => {
  let file = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html');
  res.setHeader('content-type', TYPES[path.extname(file)] ?? 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
}).listen(4173);

class Sidecar {
  waiting = new Map(); streams = new Map(); n = 0;
  constructor(dir, id, bin, configFile, configs) {
    this.id = id; this.bin = bin;
    const base = path.join(root, dir, 'plugins', id);
    this.manifest = JSON.parse(fs.readFileSync(path.join(base, 'manifest.plugin.json')));
    const built = execSync(`ls ${path.join(root, dir)}/plugins/*/dist/bundle.mjs`).toString().trim().split('\n');
    console.log(id, 'bundle', built.join(' '));
    this.bundle = fs.readFileSync(built[0], 'utf8');
    const data = path.join('/tmp/data', bin);
    fs.mkdirSync(data, { recursive: true });
    fs.writeFileSync(path.join(data, configFile), JSON.stringify(configs));
    this.proc = spawn(path.join(base, 'sidecar/target/debug', bin), { env: { ...process.env, DEVTOOL_SERVICE_DATA_DIR: data }, stdio: ['pipe', 'pipe', 'inherit'] });
    readline.createInterface({ input: this.proc.stdout }).on('line', (line) => {
      const r = JSON.parse(line);
      if (this.streams.has(r.id)) return this.streams.get(r.id)(r.result);
      this.waiting.get(r.id)?.(r);
      this.waiting.delete(r.id);
    });
  }
  send(request) { this.proc.stdin.write(JSON.stringify({ protocol: 1, id: request.id, method: request.method, params: request.params ?? {} }) + '\n'); }
  call(request) {
    return new Promise((resolve) => {
      this.waiting.set(request.id, resolve);
      setTimeout(() => resolve({ protocol: 1, id: request.id, error: 'timed out after 30s' }), 30000);
      this.send(request);
    });
  }
  async do(method, params) { const r = await this.call({ id: `t${this.n++}`, method, params }); if (r.error) throw new Error(r.error); return r.result; }
}
const kafka = new Sidecar('kafka', 'kafka-explorer', 'devtool-svc-kafka', 'brokers.json', [{ id: 'k', name: 'Demo cluster (3 brokers)', bootstrapServers: 'localhost:19091,localhost:19092', sslEnabled: false }]);
const redis = new Sidecar('redis', 'redis-client', 'devtool-svc-redis', 'connections.json', [{ id: 'r', name: 'Demo Redis', host: 'localhost', port: 6379, useTls: false }]);
const docker = new Sidecar('containers', 'container-manager', 'devtool-svc-container', 'connections.json', [{ id: 'd', name: 'Docker', socketPath: '/var/run/docker.sock' }]);
const sidecars = [kafka, redis, docker];

const browser = await chromium.launch({ channel: 'chrome' });
let failed = 0;
const seen = new Set();
async function scene(name, plugin, settings, run) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 780 }, deviceScaleFactor: 1.5, colorScheme: 'light' });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log(name, 'PAGE ERROR', (e.stack ?? e.message).slice(0, 400)));
  page.on('console', (m) => { if (m.type() === 'error') console.log(name, 'console', m.text().slice(0, 300)); });
  page.setDefaultTimeout(8000);
  const store = { 'devtool-onboarding-completed': 'true', 'devtool-theme': 'light', 'devtool-theme-shadow': 'light', 'devtool-locale': 'en', ...settings };
  await page.exposeFunction('__host', async (cmd, args) => {
    if (cmd === 'settings_load') return { entries: store, recovered: null };
    if (cmd === 'settings_legacy_secrets') return {};
    if (cmd === 'mock_status') return { running: false, host: '', port: 0 };
    if (cmd === 'plugin:event|listen') return 1;
    if (cmd === 'secret_vault_status') return { encrypted: true, keyMode: 'keychain', readable: true, error: null };
    if (cmd === 'secret_vault_keys') return [];
    if (cmd === 'artifact_installer_list') return sidecars.map((s) => ({ kind: 'plugin', manifest: { ...s.manifest, version: '0.0.1' }, source_url: 'https://example.com/m.json', bundle_path: '', installed_at: 1, market_id: null }));
    if (cmd === 'artifact_installer_read_bundle') return sidecars.find((s) => s.id === args.id).bundle;
    if (cmd === 'service_call') return sidecars.find((s) => s.bin === args.request.bin).call(args.request);
    if (cmd === 'service_stream_start') {
      const s = sidecars.find((x) => x.bin === args.request.bin);
      const id = Number(String(args.channel).split(':')[1]);
      let index = 0;
      s.streams.set(args.request.id, (message) => page.evaluate(([i, m]) => window.__TAURI_INTERNALS__.runCallback(i, m), [id, { index: index++, message }]).catch(() => {}));
      s.send(args.request);
    } else if (!seen.has(cmd)) { seen.add(cmd); console.log('answered null:', cmd); }
    return null;
  });
  await page.addInitScript(() => {
    const callbacks = new Map(); let n = 1;
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
      transformCallback: (cb) => { callbacks.set(n, cb); return n++; },
      unregisterCallback: (id) => callbacks.delete(id),
      runCallback: (id, data) => callbacks.get(id)?.(data),
      convertFileSrc: (p) => p,
      invoke: (cmd, args) => window.__host(cmd, JSON.parse(JSON.stringify(args ?? {}))),
    };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  });
  try {
    await page.goto(`http://localhost:4173/installed/url/${plugin}`);
    await run(page);
    await page.waitForTimeout(700);
    console.log(name, 'ok');
  } catch (e) { failed++; console.log(name, 'FAILED', e.message.split('\n').slice(0, 3).join(' | ')); }
  await page.screenshot({ path: path.join(out, `${name}.png`) });
  await context.close();
}
const j = JSON.stringify;
const inKafka = (over) => Object.fromEntries(Object.entries({ selectedBrokerId: 'k', connectedBrokerId: 'k', view: 'topics', 'info-dismissed': true, ...over }).map(([k, v]) => [`devtool:kafka-explorer:${k}`, j(v)]));
const inRedis = (over) => Object.fromEntries(Object.entries({ selectedConnId: 'r', connectedConnId: 'r', view: 'keys', db: 0, ...over }).map(([k, v]) => [`devtool:redis-client:${k}`, j(v)]));
const inDocker = (over) => Object.fromEntries(Object.entries({ selectedConnId: 'd', connectedConnId: 'd', view: 'containers', ...over }).map(([k, v]) => [`devtool:container-manager:${k}`, j(v)]));
const topic = (name, tab) => inKafka({ view: 'topic', selectedTopic: name, selectedTab: tab });

// ── Checks that no picture shows ──
async function check(name, run) {
  try { console.log('CHECK', name, 'ok', j(await run())); } catch (e) { failed++; console.log('CHECK', name, 'FAILED', e.message); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await check('kafka: every partition has offsets', async () => {
  const d = await kafka.do('topic-details', { configId: 'k', topic: 'orders' });
  const total = d.partitions.reduce((n, p) => n + p.latestOffset - p.earliestOffset, 0);
  if (total !== 600 || d.warnings.length) throw new Error(j(d));
  return d.partitions.map((p) => `P${p.id} on broker ${p.leader}: ${p.latestOffset}`);
});
await check('kafka: groups of all brokers', async () => {
  const g = await kafka.do('list-groups', { configId: 'k' });
  if (g.groups.length !== 6 || g.warnings.length) throw new Error(j(g));
  return g.groups.map((x) => `${x.groupId} ${x.state}`);
});
await check('kafka: messages since a time', async () => {
  const m = await kafka.do('fetch-messages', { configId: 'k', topic: 'orders', partition: 0, offset: -1, limit: 5, startTimestamp: Date.now() - 3600_000 });
  if (m.length !== 5 || m[0].offset !== 0) throw new Error(j(m));
  return m.length;
});
await check('kafka: stop ends every partition', async () => {
  let events = []; const id = 'stream-1';
  kafka.streams.set(id, (e) => events.push(e));
  kafka.send({ id, method: 'consume-start', params: { configId: 'k', topic: 'orders', from: 'latest' } });
  while (!events.length) await sleep(100);
  await sleep(2500);
  const send = async () => { for (let p = 0; p < 6; p++) await kafka.do('produce', { configId: 'k', topic: 'orders', partition: p, key: null, value: 'x', headers: {} }); await sleep(2500); };
  await send();
  const before = events.filter((e) => e.type === 'message').length;
  await kafka.do('consume-stop', { consumerId: events[0].consumerId });
  await send();
  const after = events.filter((e) => e.type === 'message').length;
  if (before !== 6 || after !== 6) throw new Error(`${before} before stop, ${after} after`);
  return { before, after };
});

// ── Kafka ──
await scene('kafka-1-produce-partition', 'kafka-explorer', inKafka({ view: 'produce' }), async (p) => {
  const box = p.getByPlaceholder(/topic/i).first();
  await box.fill('orders'); await box.press('Enter');
  await p.locator('#pk-key').fill('order-1042');
  await p.locator('.cm-content').last().click();
  await p.keyboard.type('{"orderId":1042}');
  await p.getByRole('button', { name: /Send Message/ }).click();
  await p.getByText(/partition \d+ @ offset/).waitFor();
});
await scene('kafka-2-groups', 'kafka-explorer', inKafka({ view: 'groups' }), async (p) => { await p.getByText('fraud-check').waitFor(); });
await scene('kafka-3-config-kafka4', 'kafka-explorer', topic('orders', 'config'), async (p) => { await p.getByText('retention.ms').first().waitFor(); });
await scene('kafka-4-latest-after-retention', 'kafka-explorer', topic('payments', 'data'), async (p) => {
  await p.getByRole('button', { name: 'Fetch', exact: true }).click();
  await p.getByText('990', { exact: true }).first().waitFor();
});
await scene('kafka-5-consumers', 'kafka-explorer', topic('orders', 'consumers'), async (p) => { await p.getByText('billing').first().waitFor(); });
await scene('kafka-7-access-note', 'kafka-explorer', inKafka({ 'info-dismissed': false }), async (p) => { await p.getByText('a partition\'s leader').first().waitFor(); });
execSync('docker stop kafka3'); await sleep(12000);
await scene('kafka-6-broker-down', 'kafka-explorer', topic('audit-log', 'properties'), async (p) => { await p.getByText(/No offsets for/).first().waitFor({ timeout: 20000 }); });

// ── Redis ──
await scene('redis-1-search', 'redis-client', inRedis({}), async (p) => {
  await p.getByPlaceholder(/Filter by prefix/).fill('invoice:');
  await p.getByText('invoice:2026-12').waitFor();
});
await scene('redis-1b-db0', 'redis-client', inRedis({ db: 0, view: 'overview' }), async (p) => { await p.waitForTimeout(2500); console.log('db box:', await p.locator('[role=combobox]').allInnerTexts()); });
await scene('redis-2-binary-key-listed', 'redis-client', inRedis({ db: 1 }), async (p) => { await p.getByText(/\\xAC\\xED/).waitFor(); });
await scene('redis-3-binary-key-open', 'redis-client', inRedis({ db: 1 }), async (p) => { await p.getByText(/\\xAC\\xED/).click(); await p.getByText('owner').waitFor(); });
await scene('redis-4-ttl', 'redis-client', inRedis({ db: 1, view: 'key', selectedKey: 'greeting' }), async (p) => {
  await p.locator('textarea').fill('hello again');
  await p.getByRole('button', { name: /^Save/ }).click();
  await p.waitForTimeout(800);
  await p.getByRole('button', { name: 'Refresh' }).click();
  await p.waitForTimeout(800);
  await p.getByRole('button', { name: 'Edit', exact: true }).last().click();
  await p.getByPlaceholder('seconds').fill('0');
});
console.log('greeting:', execSync('docker exec redis redis-cli -n 1 GET greeting; docker exec redis redis-cli -n 1 TTL greeting').toString().trim().replace('\n', ', ttl '));

// ── Containers ──
await scene('containers-1-before', 'container-manager', inDocker({}), async (p) => { await p.getByText('slow-worker').waitFor(); });
await scene('containers-2-stopped', 'container-manager', inDocker({}), async (p) => {
  const row = p.locator('tr', { hasText: 'slow-worker' });
  await row.waitFor(); await row.hover();
  const start = Date.now();
  await row.getByTitle('Stop').click();
  await row.getByTitle('Start').waitFor({ timeout: 28000 });
  console.log('stop took', Date.now() - start, 'ms');
});
console.log('slow-worker:', execSync("docker inspect -f '{{.State.Status}}' slow-worker").toString().trim());

await browser.close(); web.close(); sidecars.forEach((s) => s.proc.kill());
console.log(`${failed} failed`);
process.exit(0);
