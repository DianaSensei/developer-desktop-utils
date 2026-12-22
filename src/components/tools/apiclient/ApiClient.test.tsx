// The whole tool, over data saved by an older version: it has to open as it was
// left, and the shortcuts people bring from Postman have to do their usual job.

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const saved = new Map<string, string>();
vi.mock('@/lib/persistentStore', () => ({
  storageGet: (k: string) => (saved.has(k) ? saved.get(k)! : null),
  storageSet: (k: string, v: string) => { saved.set(k, v); },
  storageRemove: (k: string) => { saved.delete(k); },
  flushPersistentStore: () => Promise.resolve(),
}));

Element.prototype.scrollIntoView = vi.fn();

// As older versions wrote it: the first storage keys, no folder or collection
// auth, headers or variables, and a request without settings or path params.
const OLD = {
  'devtool:apiclient:collections': [{
    id: 'shop', name: 'Shop', items: [
      { type: 'folder', id: 'products', name: 'Products', items: [{
        type: 'request', id: 'create', name: 'Create product', method: 'POST', url: 'https://api.test/products',
        params: [], headers: [{ id: 'h', key: 'X-Team', value: 'web', enabled: true }],
        body: { mode: 'raw', raw: '{"a":1}', form: [] },
        auth: { type: 'bearer', token: 'demo', username: '', password: '' },
        script: { req: '', res: '' }, assertions: [], tests: 'test("ok", () => {});',
      }] },
    ],
  }, { id: 'other', name: 'Other', items: [] }],
  'devtool:apiclient:activeRequest': 'create',
  'devtool:apiclient:openTabs': ['create'],
};

beforeEach(() => {
  saved.clear();
  for (const [k, v] of Object.entries(OLD)) saved.set(k, JSON.stringify(v));
  localStorage.clear();
  for (const [k, v] of Object.entries(OLD)) localStorage.setItem(k, JSON.stringify(v));
});
afterEach(cleanup);

async function open() {
  const { ApiClient } = await import('./ApiClient');
  const { ApiClientRuntimeProvider } = await import('./mcpRuntimeContext');
  const { AppConfigProvider } = await import('@/contexts/AppConfigContext');
  render(<AppConfigProvider><ApiClientRuntimeProvider><ApiClient /></ApiClientRuntimeProvider></AppConfigProvider>);
}
const press = (key: string, over = {}) => act(() => { fireEvent.keyDown(window, { key, ctrlKey: true, ...over }); });
const openTab = (name: string) => fireEvent.click(screen.getAllByRole('button', { name: new RegExp(`^${name}`) })[0]);
const names = () => Array.from(document.querySelectorAll('[data-tree-row]')).map((r) => r.querySelector('.truncate')?.textContent);
const requestName = () => (screen.getByLabelText('Request name') as HTMLInputElement).value;

describe('API Client over older saved data', () => {
  it('opens the request that was open, with everything it had', async () => {
    await open();
    expect(requestName()).toBe('Create product');
    openTab('Headers');
    expect((screen.getAllByPlaceholderText('Key')[0] as HTMLInputElement).value).toBe('X-Team');
    openTab('Authorization');
    expect(screen.getAllByText('Bearer Token').length).toBeGreaterThan(0);
    openTab('Body');
    expect(screen.getByRole('radio', { name: 'raw' }).getAttribute('aria-checked')).toBe('true');
    // Its only script is a test, so Scripts opens there.
    openTab('Scripts');
    expect(screen.getByText('Test Script')).toBeTruthy();
  });

  it('⌘T and ⌘N add a request beside the open one, not in the first collection root', async () => {
    await open();
    press('t');
    expect(names()).toEqual(['Shop', 'Products', 'Create product', 'New Request', 'Other']);
    expect(requestName()).toBe('New Request');
    press('n');
    expect(names().filter((n) => n === 'New Request')).toHaveLength(2);
    expect(document.querySelectorAll('[data-depth="2"]')).toHaveLength(3);
  });

  it('⌘D duplicates, ⌘S says it is saved, ⌘O opens Import', async () => {
    await open();
    press('d');
    expect(requestName()).toBe('Create product copy');
    press('s');
    expect(screen.getByRole('status').textContent).toMatch(/^\s*Saved\./);
    press('o');
    expect(screen.getByRole('dialog').textContent).toContain('Postman collection or environment');
  });

  it('hides the sidebar and brings it back', async () => {
    await open();
    fireEvent.click(screen.getByTitle('Hide sidebar'));
    expect(screen.getByRole('tree', { hidden: true }).closest('.hidden')).toBeTruthy();
    fireEvent.click(screen.getByTitle('Show sidebar'));
    expect(screen.getByRole('tree').closest('.hidden')).toBeNull();
  });
});
