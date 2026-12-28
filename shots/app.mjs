// Drives the real desktop app (WebKit window, Rust side and all) through
// WebDriver. All data is made up.
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const [target, root, out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const exe = ['devtool', 'desktop-devtool-app', 'DevTool'].map((n) => path.join(target, n)).find((p) => fs.existsSync(p));
console.log('exe', exe, fs.readdirSync(target).join(' '));
const data = path.join(os.homedir(), '.local/share/com.desktop-devtool-app');
const file = (n) => path.join(data, n);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const driver = spawn(path.join(os.homedir(), '.cargo/bin/tauri-driver'), [], { stdio: 'inherit' });
await sleep(1500);

async function wd(method, url, body) {
  const r = await fetch(`http://127.0.0.1:4444${url}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60000) });
  const { value } = await r.json();
  if (value?.error) throw new Error(`${value.error}: ${value.message}`);
  return value;
}
let s;
async function launch() {
  s = `/session/${(await wd('POST', '/session', { capabilities: { alwaysMatch: { 'tauri:options': { application: exe }, browserName: 'wry' } } })).sessionId}`;
  await until(() => js("return document.querySelector('#root')?.childElementCount > 0"), 'the window to show', 30000);
  // The build is older than the last release, so it offers the update.
  await until(() => js("const b=[...document.querySelectorAll('button')].find((x) => ['Để sau', 'Later'].includes(x.textContent.trim())); b?.click(); return !!b"), 'the update note', 12000).catch((e) => console.log(e.message));
  await sleep(1500);
}
const js = (script, ...args) => wd('POST', `${s}/execute/sync`, { script, args });
const find = async (css) => Object.values(await wd('POST', `${s}/element`, { using: 'css selector', value: css }))[0];
const type = async (css, text) => { const e = await find(css); await wd('POST', `${s}/element/${e}/click`, {}); await wd('POST', `${s}/element/${e}/value`, { text }); };
const go = async (route) => { await js("history.pushState({}, '', arguments[0]); dispatchEvent(new PopStateEvent('popstate'))", route); await sleep(2500); };
const text = () => js('return document.body.innerText');
const press = (label) => js("const b=[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === arguments[0]); if (!b) throw new Error('no button ' + arguments[0]); b.click()", label);
const shot = async (name) => { fs.writeFileSync(path.join(out, `${name}.png`), Buffer.from(await wd('GET', `${s}/screenshot`), 'base64')); console.log(name, 'taken'); };
async function until(test, what, ms = 10000) {
  for (const end = Date.now() + ms; ;) { if (await test()) return; if (Date.now() > end) throw new Error(`waited for ${what}`); await sleep(250); }
}
// Like a crash or a power cut: nothing gets to run on the way out.
async function crash() { execSync(`pkill -9 -f '^${exe}( |$)' || true`); await sleep(1000); await wd('DELETE', s).catch(() => {}); await sleep(1000); }
let failed = 0;
async function scene(name, run) {
  try { await run(); console.log(name, 'ok'); }
  catch (e) { failed++; console.log(name, 'FAILED', e.message); if (s) { await shot(`${name}-failed`).catch(() => {}); console.log((await text().catch(() => '')).slice(0, 600)); } }
}


// ── The plugins, installed as the app's installer leaves them ──
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const records = [];
function install(dir, id, bin, configFile, configs) {
  const base = path.join(root, dir, 'plugins', id);
  const bundle = fs.readFileSync(execSync(`ls ${root}/${dir}/plugins/*/dist/bundle.mjs`).toString().trim().split('\n')[0]);
  const at = file(`plugins/${id}`); fs.mkdirSync(at, { recursive: true });
  fs.writeFileSync(path.join(at, 'bundle.mjs'), bundle);
  const version = '9.9.9';
  const manifest = { ...JSON.parse(fs.readFileSync(path.join(base, 'manifest.plugin.json'))), version, entry: 'https://example.com/bundle.mjs', integrity: sha(bundle) };
  delete manifest.kind;
  records.push({ kind: 'plugin', manifest, source_url: 'https://example.com/plugin.json', bundle_path: path.join(at, 'bundle.mjs'), installed_at: 1, market_id: null });
  const service = file(`services/${bin}/${version}`); fs.mkdirSync(service, { recursive: true });
  const exeAt = path.join(service, bin);
  fs.copyFileSync(path.join(base, 'sidecar/target/debug', bin), exeAt); fs.chmodSync(exeAt, 0o755);
  records.push({ kind: 'service', manifest: { bin, version, protocol: 1, targets: { 'x86_64-unknown-linux-gnu': { url: 'https://example.com/bin', sha256: sha(fs.readFileSync(exeAt)) } } }, source_url: 'https://example.com/service.json', bin_path: exeAt, installed_at: 1, market_id: null });
  const saved = file(`service-data/${bin}`); fs.mkdirSync(saved, { recursive: true });
  // As the released versions wrote it.
  fs.writeFileSync(path.join(saved, configFile), JSON.stringify(configs, null, 2));
  return path.join(saved, configFile);
}
// The app asks, in a window of its own, before a plugin's service may run.
let asked = 0;
const allow = setInterval(() => {
  try {
    const id = execSync('xdotool search --name "(to run|ch.*y)\\?$" | tail -1', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    if (!id) return;
    if (asked++ < 2) execSync(`import -window ${id} ${out}/consent-${asked}.png`);
    execSync(`xdotool windowactivate --sync ${id} key alt+a; sleep 0.3; xdotool search --name "(to run|ch.*y)\\?$" >/dev/null 2>&1 && xdotool key Return || true`);
  } catch { /* none is up */ }
}, 700);


const P = { redis: 'demo-redis-pass', rabbit: 'demo-rabbit-pass' };
fs.mkdirSync(data, { recursive: true });
install('redis', 'redis-client', 'devtool-svc-redis', 'connections.json', [
  { id: 'r', name: 'Demo Redis', host: 'localhost', port: 6379, username: null, password: P.redis, useTls: false }]);
install('rabbit', 'rabbit-client', 'devtool-svc-rabbit', 'connections.json', [
  { id: 'm', name: 'Demo RabbitMQ', host: 'localhost', port: 15672, vhost: '/', username: 'demo', password: P.rabbit, useTls: false, amqpPort: 5672, extraHosts: [], tlsCaPem: null, clientPkcs12B64: null, clientPkcs12Password: null, heartbeat: 30, connectionName: null, amqpOnly: false }]);
install('kafka', 'kafka-explorer', 'devtool-svc-kafka', 'brokers.json', [
  { id: 'k', name: 'Demo Kafka', bootstrapServers: 'localhost:9092', sslEnabled: false }]);
install('container', 'container-manager', 'devtool-svc-container', 'connections.json', [
  { id: 'd', name: 'Demo Docker', socketPath: '/var/run/docker.sock' }]);
fs.mkdirSync(file('extensions'), { recursive: true });
fs.writeFileSync(file('extensions/index.json'), JSON.stringify(records));
fs.writeFileSync(file('app-settings.json'), JSON.stringify({
  'devtool-onboarding-completed': 'true', 'devtool-theme': 'light', 'devtool-theme-shadow': 'light', 'devtool-locale': 'vi',
  'devtool:rabbit-client:info-dismissed': 'true', 'devtool:kafka-explorer:info-dismissed': 'true',
}));
// Three AI apps "installed", one of them with settings of its own to keep.
const home = os.homedir();
fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ numStartups: 3, mcpServers: { other: { command: 'other' } }, theme: 'dark' }, null, 2));
fs.mkdirSync(path.join(home, '.cursor'), { recursive: true });
fs.mkdirSync(path.join(home, '.codex'), { recursive: true });
fs.writeFileSync(path.join(home, '.codex/config.toml'), '# mine\nmodel = "x"\n');

// ── An MCP client, talking to the server over stdio as Claude Code would ──
class Client {
  constructor(command, args = [], name = 'claude-code') {
    this.p = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'] });
    this.waiting = new Map(); this.n = 0; this.name = name; this.changed = 0;
    let buf = '';
    this.p.stdout.on('data', (d) => {
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
        const m = JSON.parse(buf.slice(0, i));
        if (m.id !== undefined) { this.waiting.get(m.id)?.(m); this.waiting.delete(m.id); }
        else if (m.method === 'notifications/tools/list_changed') this.changed++;
      }
    });
  }
  send(m) { this.p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`); }
  ask(method, params) {
    const id = ++this.n;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`${method} ${params?.name ?? ''}: no answer in 45 s`)), 45000);
      this.waiting.set(id, (m) => { clearTimeout(t); if (m.error) reject(new Error(m.error.message)); else resolve(m.result); });
      this.send({ id, method, params });
    });
  }
  async start() {
    await this.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: this.name, version: '1' } });
    this.send({ method: 'notifications/initialized' });
    return this;
  }
  async tools() { return (await this.ask('tools/list', {})).tools; }
  /** The answer as JSON; an error answer throws its text. */
  async call(name, args = {}) {
    const from = Date.now();
    const r = await this.ask('tools/call', { name, arguments: args });
    const body = r.content.map((c) => c.text).join('');
    console.log(`  ${name} ${r.isError ? 'ERROR' : 'ok'} ${Date.now() - from} ms ${body.slice(0, 230).replace(/\s+/g, ' ')}`);
    if (r.isError) throw new Error(body);
    try { return JSON.parse(body); } catch { return body; }
  }
  async refused(name, args, re) {
    const e = await this.call(name, args).then(() => null, (x) => x);
    if (!e || !re.test(e.message)) throw new Error(`${name} should have been refused with ${re}: ${e?.message}`);
  }
}
// A client on 2026-07-28: no session, and it names itself with every request.
class Modern extends Client {
  constructor(command) { super(command, [], 'modern'); this.progress = []; this.p.stdout.on('data', (d) => { for (const l of String(d).split('\n')) if (l.includes('notifications/progress')) this.progress.push(JSON.parse(l).params); }); }
  meta(more = {}) { return { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {}, 'io.modelcontextprotocol/clientInfo': { name: this.name, version: '1' }, ...more } }; }
  ask(method, params) { return super.ask(method, { ...params, ...this.meta({ progressToken: `p${this.n}` }) }); }
}
const ok = (cond, what) => { if (!cond) throw new Error(`not so: ${what}`); };
const has = (re) => async () => re.test(await text());
const mcpSettings = async () => { await go('/settings'); await js("[...document.querySelectorAll('button, a')].find((x) => x.textContent.trim() === 'MCP cho AI').click()"); await until(has(/ứng dụng AI trên máy này/iu), 'the MCP settings', 15000); await sleep(500); };
const byLabel = (label) => js("const b=document.querySelector(`[aria-label=\"${arguments[0]}\"]`); if (!b) throw new Error('nothing labelled ' + arguments[0]); b.click()", label);
const scrollTo = (t) => js("const e=[...document.querySelectorAll('main *, body *')].filter((x) => x.childElementCount === 0 && x.textContent.trim() === arguments[0])[0]; if (!e) throw new Error('no text ' + arguments[0]); e.scrollIntoView({ block: 'start' }); let p=e.parentElement; while (p) { if (p.scrollTop > 0) p.scrollTop -= 24; p = p.parentElement; }", t);
const level = (tool, name) => js("const g=[...document.querySelectorAll('[aria-label]')].find((x) => x.getAttribute('aria-label') === arguments[0]); const b=[...g.querySelectorAll('button')].find((x) => x.textContent.trim() === arguments[1]); b.click()", `Quyền MCP của ${tool}`, name);

let client;
const server = path.join(target, 'devtool-mcp-server');

await scene('0-app-closed', async () => {
  const early = await new Client(server).start();
  await early.refused('redis_scan_keys', {}, /isn't open/);
  early.p.kill();
});
await scene('1-connect', async () => {
  await launch();
  await mcpSettings();
  await scrollTo('Ứng dụng AI trên máy này'); await sleep(500);
  await shot('0-before-connect');
  await byLabel('Nối Claude Code');
  await until(has(/Đã nối Claude Code/), 'the connect note');
  await byLabel('Nối Codex'); await sleep(1000);
  const c = JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8'));
  ok(c.numStartups === 3 && c.theme === 'dark' && c.mcpServers.other.command === 'other', 'the rest of ~/.claude.json is kept');
  ok(fs.existsSync(path.join(home, '.claude.json.devtool-backup')), 'a backup');
  const toml = fs.readFileSync(path.join(home, '.codex/config.toml'), 'utf8');
  console.log(JSON.stringify(c.mcpServers.devtool), '\n' + toml);
  ok(toml.startsWith('# mine\nmodel = "x"') && toml.includes('[mcp_servers.devtool]'), 'the Codex config');
  await shot('1-connected');
  client = await new Client(c.mcpServers.devtool.command, c.mcpServers.devtool.args).start();
});
client ??= await new Client(server).start();
await scene('2-every-tool-listed-with-none-on-screen', async () => {
  let names = [];
  await until(async () => { names = (await client.tools()).map((t) => t.name); return ['redis_', 'kafka_', 'rabbit_', 'container_'].every((p) => names.some((n) => n.startsWith(p))); }, 'the plugins to register', 30000);
  console.log(names.length, names.join(' ')); console.log('  list size', JSON.stringify(await client.tools()).length);
  for (const n of ['send_request', 'run_collection', 'mock_status', 'codec_encode', 'data_convert', 'redis_scan_keys', 'kafka_fetch_messages', 'rabbit_peek_messages', 'container_logs', 'devtool_mcp_status']) ok(names.includes(n), n);
  ok(new Set(names).size === names.length, 'no tool twice');
  const t = Object.fromEntries((await client.tools()).map((x) => [x.name, x.annotations]));
  ok(t.redis_get_key.readOnlyHint === true && t.redis_command.destructiveHint === true && t.kafka_produce.destructiveHint === false, 'hints');
});
await scene('3-redis', async () => {
  const conns = await client.call('redis_list_connections');
  ok(conns[0].hasPassword === true && !JSON.stringify(conns).includes(P.redis), 'the password stays');
  ok((await client.call('redis_scan_keys', { pattern: 'order:*' })).keys.length === 2, 'two orders');
  ok((await client.call('redis_scan_keys', { type: 'hash' })).keys[0].key === 'user:1', 'one hash');
  ok((await client.call('redis_get_key', { key: 'user:1' })).fields.length === 2, 'fields');
  await client.call('redis_set_string', { key: 'order:3', value: 'new', ttlSeconds: 600 });
  await client.call('redis_set_string', { key: 'order:3', value: 'paid' });
  const o3 = await client.call('redis_get_key', { key: 'order:3' });
  ok(o3.value === 'paid' && o3.ttlMs > 500000, 'an edit keeps the TTL');
  ok((await client.call('redis_command', { command: ['HGET', 'user:1', 'city'] })).reply === 'Hue', 'a command');
  await client.refused('redis_command', { command: ['FLUSHALL'] }, /not available over MCP/);
  await client.refused('redis_command', { command: ['HGET', 'order:1', 'x'] }, /WRONGTYPE/);
  await client.call('redis_overview'); await client.call('redis_slowlog');
  ok((await client.call('redis_delete_keys', { keys: ['order:3', 'nope'] })).deleted === 1, 'deleted');
});
await scene('4-kafka', async () => {
  await client.call('kafka_create_topic', { topic: 'orders', partitions: 3 });
  await until(async () => (await client.call('kafka_topic_details', { topic: 'orders' })).partitions.length === 3, 'the topic', 20000);
  for (const [i, city] of ['Hue', 'Da Nang', 'Hue', 'Can Tho', 'Hue'].entries()) await client.call('kafka_produce', { topic: 'orders', key: `order-${i}`, value: JSON.stringify({ id: i, city }), headers: { source: 'mcp' } });
  const all = await client.call('kafka_fetch_messages', { topic: 'orders' });
  ok(all.messages.length === 5 && JSON.parse(all.messages[0].value).id === 4 && all.complete, 'newest first, across partitions');
  ok((await client.call('kafka_fetch_messages', { topic: 'orders', contains: 'hue', limit: 2 })).matched === 3, 'found by text');
  ok((await client.call('kafka_fetch_messages', { topic: 'orders', from: 'earliest', limit: 1 })).messages.length === 1, 'oldest');
  ok((await client.call('kafka_fetch_messages', { topic: 'orders', sinceMinutes: 5 })).messages.length === 5, 'since');
  await client.call('kafka_topic_details', { topic: 'orders', includeConfig: true, includeGroups: true });
  await client.call('kafka_list_groups');
});
await scene('5-rabbit', async () => {
  await client.call('rabbit_create_queue', { queue: 'orders' });
  await client.call('rabbit_create_exchange', { exchange: 'shop', type: 'topic' });
  await client.call('rabbit_bind_queue', { queue: 'orders', exchange: 'shop', routingKey: 'order.*' });
  for (const id of [1, 2, 3]) ok((await client.call('rabbit_publish', { exchange: 'shop', routingKey: 'order.new', payload: `{"id":${id}}` })).routed === true, 'routed');
  ok((await client.call('rabbit_publish', { exchange: 'shop', routingKey: 'nobody', payload: 'x' })).routed === false, 'not routed');
  ok((await client.call('rabbit_peek_messages', { queue: 'orders', limit: 2 })).messages.length === 2, 'two of three');
  await sleep(500);
  const again = await client.call('rabbit_peek_messages', { queue: 'orders' });
  ok(again.messages.length === 3 && again.messages[0].payload === '{"id":1}', 'peeking takes nothing out');
  ok((await client.call('rabbit_queue_details', { queue: 'orders' })).bindings.some((b) => b.routingKey === 'order.*'), 'the binding');
  await client.call('rabbit_list_queues'); await client.call('rabbit_list_exchanges', { query: 'shop' }); await client.call('rabbit_overview');
  ok(!JSON.stringify(await client.call('rabbit_list_connections')).includes(P.rabbit), 'the password stays');
});
await scene('6-containers', async () => {
  const list = await client.call('container_list');
  ok(list.length === 3, 'three containers');
  const rabbit = await client.call('container_inspect', { containerId: 'rabbit' });
  ok(rabbit.env.some((e) => e === 'RABBITMQ_DEFAULT_PASS=••••••••') && !JSON.stringify(rabbit.env).includes(P.rabbit), 'env is masked');
  ok(/Ready to accept/.test((await client.call('container_logs', { containerId: 'redis', contains: 'ready' })).log), 'logs');
  await client.refused('container_logs', { containerId: 'nope' }, /nope|No such/i);
  await client.call('container_stats', { containerId: list[0].id });
  await client.call('container_list_volumes'); await client.call('container_list_networks'); await client.call('container_detect_sockets');
});
await scene('7-api-client', async () => {
  const http = await import('node:http');
  const local = http.createServer((q, r) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ path: q.url, auth: q.headers.authorization ?? null })); }).listen(8123);
  const sent = await client.call('send_request', { request: { method: 'GET', url: 'http://localhost:8123/one' } });
  ok(JSON.stringify(sent).includes('/one'), 'sent');
  const imported = await client.call('import_requests', { content: "curl http://localhost:8123/two -H 'Authorization: Bearer demo-token-123'" });
  console.log('  imported', JSON.stringify(imported).slice(0, 300));
  const found = await client.call('search_requests', { query: '/two' });
  ok(JSON.stringify(found).includes('/two'), 'found');
  ok(!JSON.stringify(await client.call('list_collections')).includes('demo-token-123'), 'the token stays');
  console.log('  history', JSON.stringify(await client.call('list_history', {})).slice(0, 200));
  ok(/a: 1/.test(JSON.stringify(await client.call('data_convert', { text: '{"a":1}', from: 'json', to: 'yaml' }))), 'yaml');
  ok(JSON.stringify(await client.call('list_ports', { port: 8123 })).includes('8123'), 'the port');
  ok(JSON.stringify(await client.call('codec_encode', { text: 'xin', algorithm: 'base64' })).includes('eGlu'), 'base64');
  const made = await client.call('add_collection', { name: 'Demo' });
  await client.call('import_requests', { content: 'curl http://localhost:8123/three', collectionId: made.id });
  await client.call('import_requests', { content: 'curl http://localhost:8123/four', collectionId: made.id });
  const run = JSON.stringify(await client.call('run_collection', { collectionId: made.id }));
  ok((run.match(/200/g) ?? []).length >= 2, 'both requests ran');
  local.close();
});
await scene('7b-wrong-arguments', async () => {
  await client.refused('redis_delete_keys', { keys: ['order:1'], conectionId: 'other' }, /Nothing was run.*conectionId.*connectionId/s);
  await client.refused('redis_get_key', {}, /"key" is required/);
  await client.refused('redis_update_connection', { connectionId: 'r', patch: { hots: 'x' } }, /patch\.hots.*host/s);
  await client.refused('send_request', { request: { url: 'http://localhost:1', haeders: [] } }, /request\.haeders/);
  ok((await client.call('redis_get_key', { key: 'order:1' })).value === 'paid', 'nothing was deleted');
  ok((await client.call('redis_scan_keys', { limit: '1' })).keys.length >= 1, 'a number sent as text');
  const { port, token } = JSON.parse(fs.readFileSync(file('mcp-bridge.json'), 'utf8'));
  const page = await fetch(`http://127.0.0.1:${port}/tools`, { headers: { authorization: `Bearer ${token}`, origin: 'https://example.com' } });
  ok(page.status === 403, 'a web page is refused');
});
await scene('7c-secrets', async () => {
  const { id } = await client.call('add_environment', { name: 'Demo env', variables: [{ key: 'KEY', value: 'demo-secret-value', secret: true }] });
  await client.refused('set_environment_variable', { environmentId: id, key: 'KEY', secret: false }, /secret/);
  ok(!JSON.stringify(await client.call('get_environment', { environmentId: id })).includes('demo-secret-value'), 'still masked');
  // The host is 127.0.0.1 instead of localhost: another address, same server.
  const moved = await client.call('redis_update_connection', { connectionId: 'r', patch: { host: '127.0.0.1' } });
  ok(moved.hasPassword === false && /removed/.test(moved.note), 'the password did not go along');
  await client.refused('redis_scan_keys', {}, /NOAUTH|auth/i);
  await client.call('redis_update_connection', { connectionId: 'r', patch: { host: 'localhost', password: P.redis } });
  ok((await client.call('redis_scan_keys', { pattern: 'order:*' })).keys.length === 2, 'back in');
  await client.refused('redis_command', { command: ['EVAL', "return redis.call('FLUSHALL')", '0'] }, /not available/);
  ok((await client.call('redis_command', { commands: [['SET', 'tmp:1', 'a'], ['APPEND', 'tmp:1', 'b'], ['DEL', 'tmp:1']] })).replies.length === 3, 'three commands');
});
await scene('7d-long-work-and-cancel', async () => {
  const http = await import('node:http');
  let gone = 0;
  const local = http.createServer((q, r) => {
    if (q.url.startsWith('/hang')) { r.on('close', () => { gone++; }); return; }
    if (q.url.startsWith('/long')) { r.end('x'.repeat(50000)); return; }
    setTimeout(() => r.end('{}'), 700);
  }).listen(8124);
  const modern = new Modern(server);
  const made = await client.call('add_collection', { name: 'Slow' });
  for (const n of [1, 2, 3]) await client.call('create_request', { collectionId: made.id, request: { name: `Step ${n}`, url: `http://localhost:8124/slow?n=${n}` } });
  const run = modern.call('run_collection', { collectionId: made.id });
  // A change is not held up by the run.
  const from = Date.now();
  await client.call('add_folder', { collectionId: made.id, name: 'Meanwhile' });
  ok(Date.now() - from < 700, 'not held up');
  ok((await run).ran === 3, 'ran');
  console.log('  progress', JSON.stringify(modern.progress));
  ok(modern.progress.length === 3 && modern.progress[2].progress === 3, 'three reports');
  const long = await client.call('send_request', { request: { url: 'http://localhost:8124/long' } });
  let body = long.response.body, next = long.response.bodyNextOffset;
  while (next) { const { response } = await client.call('get_history_entry', { historyId: long.historyId, bodyOffset: next }); body += response.body; next = response.bodyNextOffset; }
  ok(body.length === 50000, 'the whole body');
  void modern.call('send_request', { request: { url: 'http://localhost:8124/hang' } }).catch(() => {});
  await sleep(1500);
  modern.send({ method: 'notifications/cancelled', params: { requestId: modern.n, ...modern.meta() } });
  await until(async () => gone === 1, 'the request to end', 5000);
  await mcpSettings(); await scrollTo('AI vừa gọi'); await sleep(500);
  await until(has(/Đã huỷ/), 'the cancelled call in the list', 5000);
  await shot('5-cancelled');
  // Told of a tool that was turned off, since it asked for that.
  modern.changed = 0;
  void modern.ask('subscriptions/listen', { notifications: { toolsListChanged: true } }).catch(() => {});
  await sleep(4000);
  await level('Kafka Explorer', 'Tắt');
  await until(async () => modern.changed > 0, 'the changed list', 10000);
  await level('Kafka Explorer', 'Đầy đủ');
  modern.p.stdin.end(); await sleep(500);
  ok(modern.p.exitCode === 0, 'the server ended with its client');
  local.close(); local.closeAllConnections();
});
await scene('7e-containers-more', async () => {
  const modern = new Modern(server);
  ok((await modern.call('container_pull_image', { image: 'hello-world' })).tag === 'latest', 'pulled');
  await client.refused('container_pull_image', { image: 'localhost:1/none' }, /./);
  console.log('  progress', JSON.stringify(modern.progress));
  await client.call('container_set_limits', { containerId: 'redis', memoryMb: 256, memoryAndSwapMb: 256, cpus: 0.5 });
  const { resources } = await client.call('container_inspect', { containerId: 'redis' });
  ok(resources.memoryBytes === 256 * 1024 * 1024 && resources.nanoCpus === 5e8, 'the limits');
  const disk = await client.call('container_disk_usage');
  ok(disk.images.count >= 3 && disk.images.bytes > 0, 'disk usage');
  ok(Object.keys(disk.largestVolumes).length > 0, 'volume sizes');
  ok(!(await client.call('container_inspect', { containerId: 'redis' })).command.includes(P.redis), 'the password in the command is masked');
  await client.call('container_connect', { connectionId: 'd' });
  await go('/installed/url/container-manager'); await sleep(3000); await shot('6-containers-overview');
  await client.call('container_remove_volume', { name: 'demo-data' });
  await client.call('container_remove_network', { name: 'demo-net' });
  ok(!JSON.stringify(await client.call('container_list_volumes')).includes('demo-data'), 'the volume is gone');
  ok((await client.call('container_prune', { what: 'unusedImages' })).deleted > 0, 'pruned');
  ok((await client.call('container_list')).length === 3, 'the containers are all there');
  modern.p.kill();
});
await scene('7f-rabbit-request', async () => {
  await client.call('rabbit_create_queue', { queue: 'rpc' });
  const api = (at, body) => fetch(`http://localhost:15672/api/${at}`, { method: 'POST', headers: { authorization: `Basic ${Buffer.from(`demo:${P.rabbit}`).toString('base64')}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  let on = true;
  const service = (async () => { while (on) {
    const got = await api('queues/%2F/rpc/get', { count: 1, ackmode: 'ack_requeue_false', encoding: 'auto' });
    for (const m of got) console.log('  answered', JSON.stringify(await api('exchanges/%2F/amq.default/publish', { routing_key: m.properties.reply_to, payload: `pong ${m.payload}`, payload_encoding: 'string', properties: { correlation_id: m.properties.correlation_id } })));
    await sleep(200);
  } })();
  try { ok((await client.call('rabbit_request', { routingKey: 'rpc', payload: 'ping' })).payload === 'pong ping', 'the reply'); } finally { on = false; await service; }
  await client.refused('rabbit_request', { routingKey: 'nobody', payload: 'x', timeoutMs: 1000 }, /./);
  const o = await client.call('rabbit_overview');
  ok(o.nodes.length === 1 && o.nodes[0].alarms.length === 0, 'the node');
});
await scene('7g-small-tools', async () => {
  ok((await client.call('cron_next_runs', { expression: '*/15 * * * *' })).runs.length === 5, 'cron');
  ok((await client.call('dns_lookup', { name: 'example.com' })).answers.length > 0, 'dns');
});
await scene('8-hand-over', async () => {
  // Opening and closing the screen passes the tools from one listener to the
  // other; calls made meanwhile must each get one answer.
  for (const route of ['/installed/url/redis-client', '/settings', '/installed/url/redis-client', '/settings']) {
    await js("history.pushState({}, '', arguments[0]); dispatchEvent(new PopStateEvent('popstate'))", route);
    for (let i = 0; i < 6; i++) { ok((await client.call('redis_get_key', { key: 'order:1' })).value === 'paid', 'answered'); await sleep(150); }
  }
  ok((await client.tools()).some((t) => t.name === 'redis_scan_keys'), 'still listed');
});
await scene('9-levels', async () => {
  await mcpSettings();
  await level('Redis', 'Chỉ đọc'); await level('Kafka Explorer', 'Tắt'); await sleep(800);
  ok((await client.call('redis_get_key', { key: 'order:1' })).value === 'paid', 'reading is allowed');
  await client.refused('redis_delete_keys', { keys: ['order:1'] }, /read-only/);
  await client.refused('kafka_list_topics', {}, /turned off|not available|unknown/i);
  ok((await client.call('redis_get_key', { key: 'order:1' })).value === 'paid', 'nothing was deleted');
  await client.call('devtool_mcp_status');
  await client.refused('devtool_mcp_limit_tool', { tool: 'redis-client', access: 'full' }, /./);
  await scrollTo('Từng tool được làm gì'); await sleep(500);
  await shot('2-levels');
  await scrollTo('AI vừa gọi'); await sleep(500);
  await shot('3-recent-calls');
  await level('Redis', 'Đầy đủ'); await level('Kafka Explorer', 'Đầy đủ'); await sleep(1500);
  ok((await client.call('kafka_list_topics')).length > 0, 'back on');
});
await scene('10-window-hidden', async () => {
  const id = execSync(`xdotool search --onlyvisible --name '^DevTool$' | tail -1`).toString().trim();
  execSync(`xdotool windowunmap ${id}`); await sleep(70000);
  try {
    const from = Date.now();
    await client.call('redis_scan_keys'); await client.call('search_requests', { query: 'two' }); await client.call('kafka_fetch_messages', { topic: 'orders' });
    ok(Date.now() - from < 15000, 'answers in good time after more than a minute hidden');
  } finally { execSync(`xdotool windowmap ${id}`); await sleep(1500); }
});
await scene('11-app-closed-and-opened-again', async () => {
  await crash();
  await client.refused('redis_scan_keys', {}, /isn't open/);
  ok((await client.tools()).some((t) => t.name === 'redis_scan_keys'), 'the tools stay listed');
  const opening = launch();
  await until(async () => client.call('redis_get_key', { key: 'order:1' }).then((r) => r.value === 'paid', (e) => { if (!/isn't open/.test(e.message)) throw e; return false; }), 'the first answer', 60000);
  await opening;
});
await scene('12-dark', async () => {
  await crash();
  const settings = JSON.parse(fs.readFileSync(file('app-settings.json'), 'utf8'));
  fs.writeFileSync(file('app-settings.json'), JSON.stringify({ ...settings, 'devtool-theme': 'dark', 'devtool-theme-shadow': 'dark' }));
  await launch(); await mcpSettings();
  await scrollTo('Ứng dụng AI trên máy này'); await sleep(500);
  await shot('4-dark');
});
client?.p.kill();
console.log(`${failed} failed`);
clearInterval(allow);
driver.kill();
process.exit(failed ? 1 : 0);
