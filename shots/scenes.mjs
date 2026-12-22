// Clicks the first of `names` that exists, so one scene covers both versions.
const tab = async (page, names) => {
  for (const n of names) {
    const el = page.locator('button', { hasText: new RegExp(`^${n}(\\s|\\d|$)`) }).locator('visible=true').first();
    if (await el.count()) { await el.click(); return n; }
  }
  throw new Error(`no tab named ${names.join(' / ')}`);
};
const send = async (page) => { await page.keyboard.press('Control+Enter'); await page.getByText('200 OK').first().waitFor(); };

export const scenes = [
  { name: '01-sent', run: send },
  { name: '02-headers', run: async (p) => { await send(p); await tab(p, ['Headers', 'Params']); } },
  { name: '03-auth', run: async (p) => { await tab(p, ['Authorization', 'Auth']); } },
  { name: '04-scripts', run: async (p) => { await tab(p, ['Scripts', 'Script']); } },
  { name: '05-body', run: async (p) => { await p.getByText('Create product').first().click(); await tab(p, ['Body']); } },
  { name: '06-tests', run: async (p) => { await send(p); await p.getByText(/^(Test Results|Tests)/).last().click(); } },
  { name: '07-collection-menu', run: async (p) => { await p.locator('[data-tree-row]', { hasText: 'Shop API' }).first().click({ button: 'right' }); } },
  { name: '08-dark', theme: 'dark', run: send },
  { name: '09-narrow', width: 900, height: 700, run: send },
];
