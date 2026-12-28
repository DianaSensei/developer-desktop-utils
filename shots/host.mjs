// Opens the app's built window in Chrome with a stand-in for the Tauri host:
// settings live in memory, HTTP is real, services are the real sidecars.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json', '.wasm': 'application/wasm' };
export function serve(dist) {
  return http.createServer((req, res) => {
    let file = path.join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html');
    res.setHeader('content-type', TYPES[path.extname(file)] ?? 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  }).listen(4173);
}

export class Sidecar {
  waiting = new Map(); streams = new Map(); n = 0;
  constructor(root, id, bin) {
    this.id = id; this.bin = bin; this.data = path.join('/tmp/data', bin);
    const base = path.join(root, id, 'plugins', id);
    this.manifest = JSON.parse(fs.readFileSync(path.join(base, 'manifest.plugin.json')));
    this.bundle = fs.readFileSync(path.join(base, 'dist/bundle.mjs'), 'utf8');
    this.exe = path.join(base, 'sidecar/target/debug', bin);
    this.start();
  }
  start() {
    fs.rmSync(this.data, { recursive: true, force: true });
    fs.mkdirSync(this.data, { recursive: true });
    this.proc?.kill();
    this.proc = spawn(this.exe, { env: { ...process.env, DEVTOOL_SERVICE_DATA_DIR: this.data }, stdio: ['pipe', 'pipe', 'inherit'] });
    readline.createInterface({ input: this.proc.stdout }).on('line', (line) => {
      const r = JSON.parse(line);
      if (this.streams.has(r.id)) return this.streams.get(r.id)(r.result);
      this.waiting.get(r.id)?.(r);
      this.waiting.delete(r.id);
    });
  }
  send(q) { this.proc.stdin.write(JSON.stringify({ protocol: 1, id: q.id, method: q.method, params: q.params ?? {} }) + '\n'); }
  call(q) {
    return new Promise((resolve) => {
      this.waiting.set(q.id, resolve);
      setTimeout(() => resolve({ protocol: 1, id: q.id, error: 'timed out after 30s' }), 30000);
      this.send(q);
    });
  }
  async do(method, params) { const r = await this.call({ id: `t${this.n++}`, method, params }); if (r.error) throw new Error(r.error); return r.result; }
}

export async function start(out, { sidecars = [], installed }) {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome' });
  const seen = new Set();
  const vault = new Map(); // kept between scenes, like the real one
  let failed = 0;
  async function scene(name, { route = '/', store: extra = {}, locale = 'vi', theme = 'light', clipboard = '', records }, run) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 780 }, deviceScaleFactor: 1.5, colorScheme: theme });
    const page = await context.newPage();
    page.on('pageerror', (e) => console.log(name, 'PAGE ERROR', (e.stack ?? e.message).slice(0, 500)));
    page.on('console', (m) => { if (m.type() === 'error') console.log(name, 'console', m.text().slice(0, 300)); });
    page.setDefaultTimeout(8000);
    const store = { 'devtool-onboarding-completed': 'true', 'devtool-theme': theme, 'devtool-theme-shadow': theme, 'devtool-locale': locale, ...extra };
    const reqs = new Map(); let rid = 1;
    const list = records ?? installed ?? [];
    await page.exposeFunction('__host', async (cmd, args, headers) => {
      if (cmd === 'settings_load') return { entries: store, recovered: null };
      if (cmd === 'settings_legacy_secrets') return {};
      if (cmd === 'mock_status') return { running: false, host: '', port: 0 };
      if (cmd === 'plugin:event|listen') return 1;
      if (cmd === 'plugin:clipboard-manager|read_text') return clipboard;
      if (cmd === 'plugin:app|version') return '99.0.0';
      if (cmd === 'secret_vault_status') return { encrypted: true, key_mode: 'keychain', readable: true, error: null };
      if (cmd === 'secret_vault_keys') return [...vault.keys()];
      if (cmd === 'secret_vault_get') return vault.get(args.key) ?? null;
      if (cmd === 'secret_vault_set') { vault.set(args.key, args.value); return null; }
      if (cmd === 'secret_vault_delete') { vault.delete(args.key); return null; }
      if (cmd === 'artifact_installer_list') return list;
      if (cmd === 'artifact_installer_current_target_triple') return 'aarch64-apple-darwin';
      if (cmd === 'artifact_installer_fetch_manifest') { const r = await fetch(args.url); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }
      if (cmd === 'artifact_installer_read_bundle') return sidecars.find((s) => s.id === args.id).bundle;
      if (cmd === 'service_call') return sidecars.find((s) => s.bin === args.request.bin).call(args.request);
      if (cmd === 'service_stream_start') {
        const s = sidecars.find((x) => x.bin === args.request.bin);
        const id = Number(String(args.channel).split(':')[1]);
        let index = 0;
        s.streams.set(args.request.id, (message) => page.evaluate(([i, m]) => window.__TAURI_INTERNALS__.runCallback(i, m), [id, { index: index++, message }]).catch(() => {}));
        s.send(args.request);
        return null;
      }
      if (cmd === 'plugin:http|fetch') {
        reqs.set(rid, { config: JSON.parse(decodeURIComponent(headers['client-config'])), body: args });
        return rid++;
      }
      if (cmd === 'plugin:http|fetch_send') {
        const { config, body } = reqs.get(args.rid);
        const hdrs = Object.fromEntries(config.headers.filter(([k]) => !/^(content-length|host|origin)$/i.test(k)));
        const r = await fetch(config.url, { method: config.method, headers: hdrs, body: body.length ? Buffer.from(body) : undefined });
        const id = rid++;
        reqs.set(id, { chunks: [[...Buffer.from(await r.arrayBuffer()), 0], [1]] });
        return { status: r.status, statusText: r.statusText, url: r.url, headers: [...r.headers].filter(([k]) => !/encoding|length/.test(k)), rid: id };
      }
      if (cmd === 'plugin:http|fetch_read_body') return reqs.get(args.rid).chunks.shift() ?? [1];
      if (!seen.has(cmd)) { seen.add(cmd); console.log('answered null:', cmd); }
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
        invoke: (cmd, args, options) => window.__host(cmd,
          args instanceof Uint8Array ? Array.from(args) : JSON.parse(JSON.stringify(args ?? {})), options?.headers ?? {}),
      };
      window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    });
    const shot = async (suffix) => { await page.waitForTimeout(500); await page.screenshot({ path: path.join(out, `${name}${suffix ? `-${suffix}` : ''}.png`) }); };
    try {
      await page.goto(`http://localhost:4173${route}`);
      await page.waitForTimeout(800);
      await run(page, shot);
      await shot();
      console.log(name, 'ok');
    } catch (e) {
      failed++;
      console.log(name, 'FAILED', e.message.split('\n').slice(0, 4).join(' | '));
      await page.screenshot({ path: path.join(out, `${name}-FAILED.png`) }).catch(() => {});
      console.log((await page.evaluate(() => document.body.innerText).catch(() => '')).slice(0, 900));
    }
    await context.close();
  }
  return { scene, finish: async () => { await browser.close(); console.log(`${failed} failed`); process.exit(0); } };
}
