// Clicks the first of `names` that exists, so one scene covers both versions.
const tab = async (page, names) => {
  for (const n of names) {
    const el = page.locator('button', { hasText: new RegExp(`^${n}(\\s|\\d|$)`) }).locator('visible=true').first();
    if (await el.count()) { await el.click(); return n; }
  }
  throw new Error(`no tab named ${names.join(' / ')}`);
};
const send = async (page) => { await page.keyboard.press('Control+Enter'); await page.getByText('200 OK').first().waitFor(); };

// A made-up Postman export with the parts imports used to lose.
const postman = {
  info: { name: 'Photo API', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
  variable: [{ key: 'baseUrl', value: 'http://localhost:4999' }],
  item: [{ name: 'Upload photo', request: { method: 'POST', url: { raw: '{{baseUrl}}/photos?trace={{$guid}}', query: [{ key: 'trace', value: '{{$guid}}' }] }, body: { mode: 'formdata', formdata: [
    { key: 'title', value: 'Ceramic mug', type: 'text' }, { key: 'photo', type: 'file', src: '/photos/mug.png' }] } } }],
};
const importPostman = async (page) => {
  const chooser = page.waitForEvent('filechooser', { timeout: 8000 }); chooser.catch(() => {});
  const direct = page.getByRole('button', { name: 'Import', exact: true });
  if (await direct.count()) {
    await direct.first().click();
    await page.getByRole('button', { name: /Choose file/ }).click();
  } else {
    await page.locator('div:has(> div:text-is("Collections")) button[aria-label="More"]').first().click();
    await page.getByRole('menuitem', { name: /import collection/i }).first().click();
  }
  await (await chooser).setFiles({ name: 'photo-api.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(postman)) });
  await page.getByText('Upload photo').first().click();
};

export const scenes = [
  { name: '01-sent', run: send },
  { name: '02-headers', run: async (p) => { await send(p); await tab(p, ['Headers', 'Params']); } },
  { name: '03-auth', run: async (p) => { await tab(p, ['Authorization', 'Auth']); } },
  { name: '04-scripts', run: async (p) => { await tab(p, ['Scripts', 'Script']); } },
  { name: '05-body', run: async (p) => { await p.getByText('Create product').first().click(); await tab(p, ['Body']); } },
  { name: '06-tests', run: async (p) => { await send(p); await p.getByText(/^(Test Results|Tests)/).last().click(); } },
  { name: '07-collection-menu', run: async (p) => { await p.locator('[data-tree-row]', { hasText: 'Shop API' }).first().click({ button: 'right' }); } },
  { name: '10-import', run: async (p) => { await importPostman(p); await tab(p, ['Body']); } },
  { name: '11-import-dialog', only: 'pr3', run: async (p) => { await p.getByRole('button', { name: 'Import', exact: true }).first().click(); await p.getByText('Choose file').waitFor(); } },
  { name: '12-new-menu', only: 'pr3', run: async (p) => { await p.getByTitle('Create new').click(); } },
  { name: '13-collection-settings', only: 'pr3', run: async (p) => {
    await p.locator('[data-tree-row]', { hasText: 'Shop API' }).first().click({ button: 'right' });
    await p.getByText('Settings…').click();
    await p.getByRole('dialog').getByRole('button', { name: /^Variables/ }).click();
  } },
  { name: '14-old-import-menu', only: 'before', run: async (p) => { await p.locator('div:has(> div:text-is("Collections")) button[aria-label="More"]').first().click(); } },
  { name: '08-dark', theme: 'dark', run: send },
  { name: '09-narrow', width: 900, height: 700, run: send },
];
