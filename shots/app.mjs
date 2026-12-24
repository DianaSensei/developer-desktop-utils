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
  const r = await fetch(`http://127.0.0.1:4444${url}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const { value } = await r.json();
  if (value?.error) throw new Error(`${value.error}: ${value.message}`);
  return value;
}
let s;
async function launch() {
  s = `/session/${(await wd('POST', '/session', { capabilities: { alwaysMatch: { 'tauri:options': { application: exe }, browserName: 'wry' } } })).sessionId}`;
  await until(() => js("return document.querySelector('#root')?.childElementCount > 0"), 'the window to show', 30000);
  // The build is older than the last release, so it offers the update.
  await until(() => js("const b=[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Later'); b?.click(); return !!b"), 'the update note', 12000).catch((e) => console.log(e.message));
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
async function crash() { execSync(`pkill -9 -f '^${exe}' || true`); await sleep(1000); await wd('DELETE', s).catch(() => {}); await sleep(1000); }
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
const P = { redis: 'demo-redis-pass', rabbit: 'demo-rabbit-pass', p12: 'ZGVtby1jbGllbnQta2V5', p12pw: 'demo-p12-pass', sasl: 'demo-sasl-pass' };
fs.mkdirSync(data, { recursive: true });
const redisFile = install('redis', 'redis-client', 'devtool-svc-redis', 'connections.json', [
  { id: 'r', name: 'Demo Redis', host: 'localhost', port: 6379, username: null, password: P.redis, useTls: false },
  { id: 'r2', name: 'No password', host: 'localhost', port: 6380, username: null, password: null, useTls: false }]);
const rabbitConn = (id, name, over) => ({ id, name, host: 'localhost', port: 15672, vhost: '/', username: 'demo', password: P.rabbit, useTls: false, amqpPort: 5672, extraHosts: [], tlsCaPem: null, clientPkcs12B64: null, clientPkcs12Password: null, heartbeat: 30, connectionName: null, amqpOnly: false, ...over });
const rabbitFile = install('rabbit', 'rabbit-client', 'devtool-svc-rabbit', 'connections.json', [
  rabbitConn('m', 'Demo RabbitMQ', {}), rabbitConn('m2', 'With certificate', { useTls: true, clientPkcs12B64: P.p12, clientPkcs12Password: P.p12pw })]);
const kafkaFile = install('kafka', 'kafka-explorer', 'devtool-svc-kafka', 'brokers.json', [
  { id: 'k', name: 'Demo Kafka', bootstrapServers: 'localhost:9092', saslMechanism: 'PLAIN', saslUsername: 'demo', saslPassword: P.sasl, sslEnabled: false }]);
fs.mkdirSync(file('extensions'), { recursive: true });
fs.writeFileSync(file('extensions/index.json'), JSON.stringify(records));
const st = (id, over) => Object.fromEntries(Object.entries(over).map(([k, v]) => [`devtool:${id}:${k}`, JSON.stringify(v)]));
fs.writeFileSync(file('app-settings.json'), JSON.stringify({
  'devtool-onboarding-completed': 'true', 'devtool-theme': 'light', 'devtool-theme-shadow': 'light', 'devtool-locale': 'en',
  ...st('redis-client', { selectedConnId: 'r', view: 'keys', db: 0 }),
  ...st('rabbit-client', { selectedConnId: 'm', view: 'queues', 'info-dismissed': true }),
  ...st('kafka-explorer', { selectedBrokerId: 'k', 'info-dismissed': true }),
}));
fs.copyFileSync(redisFile, path.join(out, 'redis-file-before.json')); fs.copyFileSync(rabbitFile, path.join(out, 'rabbit-file-before.json'));

// The app asks, in a window of its own, before a plugin's service may run.
let asked = 0;
const allow = setInterval(() => {
  try {
    const id = execSync('xdotool search --name "to run\\?" | tail -1', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    if (!id) return;
    if (asked++ < 2) execSync(`import -window ${id} ${out}/consent-${asked}.png`);
    execSync(`xdotool windowactivate --sync ${id} key alt+a; sleep 0.3; xdotool search --name "to run\\?" >/dev/null 2>&1 && xdotool key Return || true`);
  } catch { /* none is up */ }
}, 700);

const everywhere = () => execSync(`grep -rlaE '${Object.values(P).join('|')}' '${data}' || true`).toString().trim();
const click = (label) => press(label);
const field = (css, value) => js("const e=document.querySelector(arguments[0]); const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set; set.call(e, arguments[1]); e.dispatchEvent(new Event('input',{bubbles:true}))", css, value);
const has = (re) => async () => re.test(await text());

await scene('1-redis-moved', async () => {
  await launch();
  await go('/installed/url/redis-client');
  await until(() => !fs.readFileSync(redisFile, 'utf8').includes(P.redis), 'the password to leave the file', 25000);
  await until(has(/Demo Redis/), 'the connection');
  await click('Connect');
  await until(has(/order:1/), 'the keys', 15000);
  await shot('1-redis-moved');
  fs.copyFileSync(redisFile, path.join(out, 'redis-file-after.json'));
});
await scene('2-redis-form', async () => {
  await js("document.querySelector('button[title=\"Edit\"]').click()");
  await until(has(/secret vault/), 'the form');
  await click('Test'); await until(has(/Connection successful/), 'the test');
  await shot('2-redis-form');
  // A new wrong password, then the right one again.
  await field('#rd-pass', 'demo-other-pass'); await click('Save'); await sleep(1500);
  if (/demo-/.test(fs.readFileSync(redisFile, 'utf8'))) throw new Error('a password is in the file');
  await until(has(/authentication failed/i), 'the wrong password to be refused', 10000);
  await js("document.querySelector('button[title=\"Edit\"]').click()"); await sleep(500);
  await field('#rd-pass', P.redis); await click('Save'); await sleep(1500);
  await click('Refresh'); await until(async () => !/authentication failed/i.test(await text()), 'the right one to work', 10000);
});
await scene('3-rabbit-moved', async () => {
  await go('/installed/url/rabbit-client');
  await until(() => !fs.readFileSync(rabbitFile, 'utf8').includes(P.rabbit), 'the passwords to leave the file', 25000);
  await until(has(/Demo RabbitMQ/), 'the connection');
  await click('Connect');
  await until(has(/orders/), 'the queues', 20000);
  await shot('3-rabbit-moved');
  fs.copyFileSync(rabbitFile, path.join(out, 'rabbit-file-after.json'));
});
await scene('4-kafka', async () => {
  await go('/installed/url/kafka-explorer');
  await until(() => !fs.readFileSync(kafkaFile, 'utf8').includes(P.sasl), 'the unused password to leave the file', 25000);
  const left = JSON.parse(fs.readFileSync(kafkaFile, 'utf8'));
  if (left.length !== 1 || left[0].saslUsername !== 'demo') throw new Error(JSON.stringify(left));
});
await scene('5-nothing-on-disk', async () => {
  const where = everywhere();
  console.log('files with a password in plain text:', where || 'none');
  console.log('modes:', execSync(`stat -c '%a %n' '${redisFile}' '${rabbitFile}' '${kafkaFile}'`).toString().trim());
  if (where) throw new Error(where);
});
await scene('6-after-a-crash', async () => {
  await crash(); await launch();
  await go('/installed/url/redis-client');
  await until(has(/localhost:6379/), 'the connection', 25000);
  await js("[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Keys').click()");
  await until(has(/order:1/), 'the keys', 25000);
});
await scene('7-vault-locked', async () => {
  await crash();
  // The key is out of reach, as when keychain access is denied.
  fs.renameSync(file('secrets.key'), file('secrets.key.away'));
  await launch();
  await js("const b=[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Later'); b?.click()"); await sleep(800);
  await go('/installed/url/redis-client');
  await until(has(/vault can't be opened/), 'the notice', 25000);
  await shot('7-vault-locked');
  // Editing the name must not lose the password.
  await js("document.querySelector('button[title=\"Edit\"]').click()"); await sleep(500);
  await field('#rd-name', 'Demo Redis (renamed)'); await click('Save'); await sleep(1500);
  fs.renameSync(file('secrets.key.away'), file('secrets.key'));
  await click('Try again');
  await until(async () => !/vault can't be opened/.test(await text()), 'the notice to go', 15000);
  await until(has(/renamed/), 'the new name');
  await until(has(/redis_version|Uptime|Connected clients/i), 'the overview', 15000);
  await sleep(1000);
  await shot('8-vault-back');
  if (everywhere()) throw new Error('a password is on disk: ' + everywhere());
});
console.log(`${failed} failed`);
clearInterval(allow);
driver.kill();
process.exit(0);
