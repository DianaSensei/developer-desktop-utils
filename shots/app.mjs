// Drives the real desktop app (WebKit window, Rust side and all) through
// WebDriver. All data is made up.
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [target, out] = process.argv.slice(2);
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

const notes = path.join(os.homedir(), 'notes'); const todo = path.join(notes, 'todo.md');
fs.mkdirSync(notes, { recursive: true });
fs.writeFileSync(todo, '# Việc cần làm\n\n- Gửi hoá đơn tháng 12\n');
fs.mkdirSync(data, { recursive: true });
const e = 'devtool:text-editor:';
fs.writeFileSync(file('app-settings.json'), JSON.stringify({
  'devtool-onboarding-completed': 'true', 'devtool-theme': 'light', 'devtool-theme-shadow': 'light', 'devtool-locale': 'vi',
  [`${e}folders`]: JSON.stringify([notes]), [`${e}tabs`]: JSON.stringify([todo]), [`${e}active`]: JSON.stringify(todo),
  'devtool:json:json:input': JSON.stringify('{"orderId":12345678901234567890,"amount":10000.00,"rate":1.10,"customer":"Nguyễn An"}'),
}));
fs.writeFileSync(file('editor-roots.json'), JSON.stringify({ roots: [notes], files: [] }));
// From before the encrypted vault; moved into it on the first start.
fs.writeFileSync(file('secrets.json'), JSON.stringify({ '2fa/accounts': JSON.stringify([
  { id: '1', name: 'an@example.com', issuer: 'GitHub', secret: 'JBSWY3DPEHPK3PXP', algorithm: 'SHA-1', digits: 6, period: 30, type: 'totp', counter: 0 },
  { id: '2', name: 'an@example.com', issuer: 'Google', secret: 'KRSXG5CTMVRXEZLU', algorithm: 'SHA-1', digits: 6, period: 30, type: 'totp', counter: 0 }]) }));

await scene('app-1-long-numbers', async () => {
  await launch();
  await go('/json');
  await until(async () => /12345678901234567890[\s\S]*10000\.00/.test(await text()), 'the exact numbers');
  await shot('app-1-long-numbers');
});
// Tools stay mounted when another one is open, so pick the editor on screen.
const mark = "const e=[...document.querySelectorAll('.cm-content')].find((x) => x.offsetParent && x.getClientRects().length && getComputedStyle(x).visibility !== 'hidden'); e?.setAttribute('data-shot', ''); return !!e";
await scene('app-2-unsaved-edits', async () => {
  await go('/text-editor');
  await until(() => js(mark), 'the editor');
  await type('[data-shot]', '\uE015\uE015\uE015\uE015');
  await js("document.querySelector('[data-shot]').focus(); document.execCommand('insertText', false, arguments[0])", '- Dòng này chưa lưu thì app bị tắt đột ngột');
  await sleep(2500);
  console.log('editor before the crash:', JSON.stringify(await js("return document.querySelector('[data-shot]').innerText")));
  await shot('app-2-before-the-crash');
  await crash();
  console.log('on disk:', JSON.stringify(fs.readFileSync(todo, 'utf8')), 'backups:', fs.readdirSync(file('editor-backups')).join(' '));
  await launch();
  await go('/text-editor');
  await until(async () => (await js(mark)) && (await js("return document.querySelector('[data-shot]').innerText")).includes('chưa lưu'), 'the unsaved text');
  await shot('app-2-unsaved-edits');
});
await scene('app-3-vault', async () => {
  console.log('data folder:', fs.readdirSync(data).join(' '));
  await crash();
  // The key is out of reach, as when keychain access is denied.
  fs.renameSync(file('secrets.key'), file('secrets.key.away'));
  const vault = fs.readFileSync(file('secrets.enc'), 'utf8');
  await launch();
  await until(async () => /Thử lại/.test(await text()), 'the vault dialog');
  await shot('app-3-vault-locked');
  if (fs.existsSync(file('secrets.key')) || fs.readFileSync(file('secrets.enc'), 'utf8') !== vault) throw new Error('the vault or its key was replaced');
  fs.renameSync(file('secrets.key.away'), file('secrets.key'));
  await press('Thử lại');
  await sleep(4000);
  await go('/2fa');
  await until(async () => /GitHub[\s\S]*Google/.test(await text()), 'the 2FA accounts');
  await shot('app-4-vault-back');
});
await scene('app-5-settings', async () => {
  await crash();
  const whole = fs.readFileSync(file('app-settings.json'));
  fs.writeFileSync(file('app-settings.json'), whole.subarray(0, whole.length / 2));
  await launch();
  await shot('app-5-settings-recovered');
  console.log('dialog text:', (await text()).split('\n').filter((l) => /cài đặt|sao lưu|Settings/i.test(l)).join(' / '));
  console.log('data folder:', fs.readdirSync(data).join(' '));
  JSON.parse(fs.readFileSync(file('app-settings.json')));
});
console.log(`${failed} failed`);
driver.kill();
process.exit(0);
