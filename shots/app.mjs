import path from 'node:path';
import { serve, start } from './host.mjs';
const [root, out] = process.argv.slice(2);
serve(path.join(root, 'app/dist'));

// Older copies of the published extensions, so that updates are real.
const raw = (await (await fetch('https://raw.githubusercontent.com/DianaSensei/developer-desktop-miniapp/main/catalog.json')).json()).plugins;
const old = [];
for (const id of ['redis-client', 'kafka-explorer', 'rabbit-client', 'container-manager']) {
  const p = raw.find((x) => x.id === id);
  for (const [kind, url] of [['plugin', p.pluginManifestUrl], ['service', p.serviceManifestUrl]]) {
    if (!url) continue;
    const manifest = await (await fetch(url)).json();
    old.push({ kind, manifest: { ...manifest, version: '0.0.1' }, source_url: url.replaceAll(p.version, '0.0.1'), bundle_path: '', bin_path: '', installed_at: 1, market_id: kind === 'plugin' ? 'official' : null });
  }
}
const { scene, finish } = await start(out, {});
const openPalette = async (p) => { await p.keyboard.press('Control+k'); await p.getByPlaceholder('Gõ tên tool hoặc lệnh…').waitFor(); };
const has = async (p, text) => { if (!(await p.evaluate(() => document.body.innerText)).includes(text)) throw new Error(`no "${text}" on the page`); };

await scene('app-1-search-vietnamese', { route: '/json' }, async (p) => {
  await openPalette(p); await p.keyboard.type('ma hoa'); await p.waitForTimeout(300);
  await p.getByRole('dialog').getByText(/Encode|Base64|Hash/i).first().waitFor();
});
await scene('app-2-search-setting', { route: '/json' }, async (p, shot) => {
  await openPalette(p); await p.keyboard.type('chế độ tối'); await p.getByText('Trong Cài đặt', { exact: false }).first().waitFor();
  await shot('found');
  await p.keyboard.press('Enter'); await p.waitForURL(/settings/); await has(p, 'Giao diện');
});
await scene('app-3-search-redis', { route: '/json' }, async (p) => {
  await openPalette(p); await p.keyboard.type('redis'); await p.getByText('Tìm "redis" trong Tiện ích').waitFor();
});
await scene('app-4-clipboard', { route: '/text-counter', clipboard: '{"orderId":12345678901234567890,"amount":10000.00,"customer":"Nguyễn An"}' }, async (p, shot) => {
  await openPalette(p); await p.getByText('Từ clipboard').first().waitFor(); await shot('suggested');
  await p.keyboard.press('Enter'); await p.waitForURL(/json/); await p.waitForTimeout(1200);
  await has(p, '12345678901234567890');
});
await scene('app-5-update-all', { route: '/json', records: old }, async (p, shot) => {
  await p.waitForTimeout(6000);
  await p.keyboard.press('Control+,'); await p.waitForURL(/settings/);
  await p.getByRole('button', { name: /Tiện ích/ }).first().click();
  const all = p.getByRole('button', { name: 'Cập nhật tất cả' }); await all.waitFor({ timeout: 20000 }); await shot('list');
  await all.click(); await p.getByRole('dialog').getByRole('button', { name: 'Cập nhật', exact: true }).waitFor({ timeout: 20000 });
  await p.waitForTimeout(800);
  const box = await p.getByRole('dialog').getByRole('button', { name: 'Cập nhật', exact: true }).boundingBox();
  if (!box || box.y + box.height > 780 || box.y < 0) throw new Error(`the button is off the screen: ${JSON.stringify(box)}`);
});
await scene('app-5-update-all-dark', { route: '/settings', records: old, theme: 'dark', locale: 'en' }, async (p) => {
  await p.getByRole('button', { name: /Extensions/ }).first().click();
  await p.getByRole('button', { name: 'Update all' }).waitFor({ timeout: 20000 });
});
await scene('app-6-sidebar-no-match', { route: '/json' }, async (p) => {
  await p.getByPlaceholder('Tìm tool…').first().fill('kafka'); await p.getByText('Xem trong Tiện ích').waitFor();
});
await scene('app-7-delete-workspace', { route: '/json', store: { 'devtool-workspaces': JSON.stringify({ activeId: 'a', workspaces: [
  { id: 'a', name: 'Debug backend', toolIds: ['json', 'base64', 'unix-time', 'regex'], activeToolId: 'json' },
  { id: 'b', name: 'Viết tài liệu', toolIds: ['markdown', 'diff'], activeToolId: 'markdown' }] }) } }, async (p) => {
  await p.getByTitle(/Đổi workspace/).first().click(); await p.getByText('Xoá workspace này').click();
  await p.getByText('Xoá workspace "Debug backend"?').waitFor();
});
await scene('app-8-shortcuts', { route: '/settings' }, async (p) => {
  await p.getByRole('button', { name: /Phím tắt/ }).first().click(); await p.waitForTimeout(500);
  await p.getByText('Mở Cài đặt', { exact: true }).scrollIntoViewIfNeeded(); await p.mouse.move(850, 700); await p.mouse.wheel(0, 700); await p.waitForTimeout(600);
});
await scene('app-9-hex', { route: '/json', clipboard: '48656c6c6f20446576546f6f6c' }, async (p) => {
  await openPalette(p); await p.getByText('Từ clipboard').first().waitFor(); await p.keyboard.press('Enter');
  await p.waitForTimeout(1500);
  const values = await p.locator('textarea').evaluateAll((l) => l.map((x) => x.value));
  if (!values.includes('Hello DevTool') && !(await p.evaluate(() => document.body.innerText)).includes('Hello DevTool')) throw new Error(`not decoded: ${JSON.stringify(values)}`);
});
await scene('app-10-group-last-used', { route: '/data-converter' }, async (p) => {
  await p.getByRole('link', { name: /API Client/ }).first().click(); await p.waitForTimeout(500);
  await p.getByRole('link', { name: /JSON & Data/ }).first().click(); await p.waitForURL(/data-converter/);
});
await finish();
