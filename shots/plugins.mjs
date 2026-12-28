import { execSync } from 'node:child_process';
import path from 'node:path';
import { serve, start, Sidecar } from './host.mjs';
const [root, out] = process.argv.slice(2);
serve(path.join(root, 'app/dist'));
const redis = new Sidecar(root, 'redis-client', 'devtool-svc-redis');
const kafka = new Sidecar(root, 'kafka-explorer', 'devtool-svc-kafka');
const rabbit = new Sidecar(root, 'rabbit-client', 'devtool-svc-rabbit');
const docker = new Sidecar(root, 'container-manager', 'devtool-svc-container');
const sidecars = [redis, kafka, rabbit, docker];
const installed = sidecars.map((s) => ({ kind: 'plugin', manifest: { ...s.manifest, version: '0.0.1' }, source_url: 'https://example.com/m.json', bundle_path: '', installed_at: 1, market_id: null }));
const { scene, finish } = await start(out, { sidecars, installed });
const at = (id, over = {}) => ({ route: `/installed/url/${id}`, locale: 'en', store: Object.fromEntries(Object.entries({ 'info-dismissed': true, ...over }).map(([k, v]) => [`devtool:${id}:${k}`, JSON.stringify(v)])) });
const body = (p) => p.evaluate(() => document.body.innerText);
const expect = (ok, what) => { if (!ok) throw new Error(`expected ${what}`); };
const button = (p, name) => p.getByRole('button', { name, exact: true });

// ── Redis ──
await scene('redis-1-connect', at('redis-client'), async (p, shot) => {
  await button(p, 'Add connection').last().click();
  await p.locator('#rd-name').fill('Demo Redis'); await shot('form');
  await p.locator('#rd-name').press('Enter');
  await button(p, 'Disconnect').waitFor();
});
const rid = (await redis.do('list-configs', {}))[0].id;
const inRedis = (over) => at('redis-client', { selectedConnId: rid, connectedConnId: rid, view: 'keys', db: 0, ...over });
await scene('redis-2-search', inRedis(), async (p, shot) => {
  await p.getByPlaceholder(/Filter by prefix/).fill('order');
  const more = button(p, 'Search anywhere in the name'); await more.waitFor(); await shot('no-match');
  await more.click(); await p.getByText('user:2:order:1001').waitFor(); await shot('found');
  await p.getByText('user:2:order:1001').click(); await button(p, 'View as JSON').waitFor();
  await button(p, 'View as JSON').click(); await p.waitForTimeout(500);
  const text = await p.locator('textarea').first().inputValue();
  expect(/12345678901234567890/.test(text) && /10000\.00/.test(text), `exact numbers, got ${text}`); await shot('json');
  await p.getByTitle(/Back/).first().click(); await p.getByText('user:2:order:1001').waitFor();
  expect(await p.getByPlaceholder(/Filter by prefix/).inputValue() === '*order*', 'the search kept');
});

// ── Kafka ──
await scene('kafka-1-connect', at('kafka-explorer'), async (p, shot) => {
  await button(p, 'Add broker').last().click();
  await p.locator('#kf-name').fill('Demo Kafka'); await p.locator('#kf-brokers').fill('localhost:9092'); await shot('form');
  await p.locator('#kf-brokers').press('Enter');
  await button(p, 'Disconnect').waitFor({ timeout: 20000 });
});
const kid = (await kafka.do('list-configs', {}))[0].id;
const inKafka = (over) => at('kafka-explorer', { selectedBrokerId: kid, connectedBrokerId: kid, view: 'topic', selectedTopic: 'orders', selectedTab: 'data', ...over });
const seqs = async (p) => [...(await body(p)).matchAll(/order-(\d+)\b/g)].map((m) => Number(m[1]));
await scene('kafka-2-all-partitions', inKafka(), async (p, shot) => {
  await p.getByText('All 6 partitions').waitFor(); await p.getByText('order-200', { exact: true }).waitFor({ timeout: 20000 });
  await shot('list');
  await p.getByText('order-200', { exact: true }).click(); await p.getByText('Message Detail', { exact: false }).waitFor();
  expect((await body(p)).includes('90071992547409931234'), 'the exact id in the detail');
});
await scene('kafka-3-older-pages', inKafka(), async (p) => {
  await p.getByText('order-200', { exact: true }).waitFor({ timeout: 20000 });
  for (let i = 0; i < 12; i++) {
    const more = p.getByRole('button', { name: /older|Load more/i }).last();
    if (!(await more.count())) break;
    await more.click(); await p.waitForTimeout(900);
  }
  const all = await seqs(p); const unique = new Set(all);
  console.log('CHECK kafka paging: rows', all.length, 'different', unique.size, 'of 200');
  expect(all.length === 200 && unique.size === 200, 'every message exactly once');
});
await scene('kafka-4-send', inKafka({ view: 'produce' }), async (p, shot) => {
  const box = p.getByPlaceholder(/topic/i).first(); await box.fill('orders'); await box.press('Enter');
  await p.locator('.cm-content').last().click(); await p.keyboard.insertText('{"orderId":90071992547409931234,"amount":10.50}');
  await button(p, 'Format').click(); await p.keyboard.press('Control+Enter');
  await p.getByText(/partition \d+ @ offset/).waitFor(); await shot('sent');
  const text = await p.locator('.cm-content').last().innerText();
  expect(/90071992547409931234/.test(text) && /10\.50/.test(text) && !/\n\n/.test(text), `the payload as typed, got ${JSON.stringify(text)}`);
  await p.getByText('Batch', { exact: true }).click();
  await p.locator('.cm-content').last().click(); await p.keyboard.press('Control+a'); await p.keyboard.insertText('không phải JSON'); await p.keyboard.press('Control+Enter');
  await p.getByText('Batch value must be valid JSON').waitFor(); await p.waitForTimeout(6500);
  expect(await p.getByText('Batch value must be valid JSON').isVisible(), 'the error still there after 6.5 s');
});
await scene('kafka-5-remove', inKafka({ view: 'topics' }), async (p) => { await p.getByTitle('Remove this saved broker').click(); await p.getByRole('dialog').waitFor(); });

// ── RabbitMQ ──
await scene('rabbit-1-connect', at('rabbit-client'), async (p, shot) => {
  await button(p, 'Add connection').last().click();
  await p.locator('#rb-name').fill('Demo RabbitMQ'); await p.locator('#rb-hosts').fill('localhost:5672');
  await p.getByRole('switch', { name: 'Enable management API' }).click(); await shot('form');
  await p.locator('#rb-name').press('Enter');
  await button(p, 'Disconnect').waitFor({ timeout: 20000 }); await p.waitForTimeout(1500);
});
const bid = (await rabbit.do('list-configs', {}))[0].id;
const inRabbit = (over) => at('rabbit-client', { selectedConnId: bid, connectedConnId: bid, view: 'queues', ...over });
await scene('rabbit-2-search-kept', inRabbit(), async (p) => {
  const box = p.getByPlaceholder('Search queues by name…'); await box.fill('order');
  await p.getByText('order.paid').click(); await p.getByTitle(/Back/).first().click();
  await p.getByText('order.paid').waitFor(); expect(await box.inputValue() === 'order', 'the search kept');
});
await scene('rabbit-3-send', inRabbit({ view: 'rpc' }), async (p) => {
  await p.getByPlaceholder('queue name').fill('order.created'); await p.keyboard.press('Escape');
  await p.locator('.cm-content').first().click(); await p.keyboard.insertText('{"orderId":90071992547409931234,"amount":10.50}');
  await button(p, 'Format').click(); await p.locator('.cm-content').first().click(); await p.keyboard.press('Control+Enter'); await p.waitForTimeout(2000);
  const got = execSync(`curl -s -u guest:guest -H 'content-type: application/json' -X POST http://localhost:15672/api/queues/%2F/order.created/get -d '{"count":5,"ackmode":"ack_requeue_true","encoding":"auto"}'`).toString();
  console.log('CHECK rabbit got', JSON.parse(got).map((m) => m.payload));
  const all = JSON.parse(got); expect(all.length === 1 && /90071992547409931234/.test(all[0].payload) && /10\.50/.test(all[0].payload), 'one message with exact numbers');
});

// ── Containers ──
await scene('containers-1-connect', at('container-manager'), async (p, shot) => {
  await button(p, 'Add connection').last().click();
  await p.locator('#cd-name').fill('Docker'); await p.locator('#cd-socket').fill('/var/run/docker.sock'); await shot('form');
  await p.locator('#cd-socket').press('Enter'); await button(p, 'Disconnect').waitFor({ timeout: 20000 });
});
const did = (await docker.do('list-configs', {}))[0].id;
const inDocker = (over) => at('container-manager', { selectedConnId: did, connectedConnId: did, view: 'containers', ...over });
await scene('containers-2-start-failed', inDocker(), async (p) => {
  const row = p.locator('tr', { hasText: 'web-frontend-v2' }); await row.waitFor(); await row.hover(); await row.getByTitle('Start').click();
  await p.getByTitle('Dismiss').waitFor({ timeout: 20000 }); expect(await row.isVisible(), 'the list still there');
  const said = await body(p); expect(/web-frontend-v2: .*port is already allocated/.test(said) && !/gọi dịch vụ|status code/.test(said), 'a plain reason');
});
await scene('containers-3-several-failed', inDocker(), async (p) => {
  for (const n of ['web-frontend-v2', 'admin-ui', 'nightly-job']) await p.locator('tr', { hasText: n }).getByTitle('Select container').click();
  await button(p, 'Start').first().click(); await p.getByTitle('Dismiss').waitFor({ timeout: 20000 }); await p.waitForTimeout(800);
  expect(/2 of 3 failed \(/.test(await body(p)), 'which of the three failed');
});
sidecars.forEach((s) => s.proc.kill());
await finish();
