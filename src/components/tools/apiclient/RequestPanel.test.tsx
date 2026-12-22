// The builder's tabs and body row: the parts someone coming from Postman looks
// for by name.

import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { RequestPanel, firstScriptTab, type RequestPanelTab } from './RequestPanel';
import { type ApiRequest, type Auth, newAuth, newRequest } from './types';

function Harness({ initial, tab: first = 'params', auth = null, onRequest }: {
  initial: ApiRequest; tab?: RequestPanelTab; auth?: Auth | null; onRequest?: (r: ApiRequest) => void;
}) {
  const [request, setRequest] = useState(initial);
  const [tab, setTab] = useState<RequestPanelTab>(first);
  return (
    <RequestPanel
      request={request}
      onChange={(p) => setRequest((r) => { const next = { ...r, ...p }; onRequest?.(next); return next; })}
      vars={{}}
      tab={tab}
      onTabChange={setTab}
      inherited={{ auth, headers: [] }}
    />
  );
}

describe('RequestPanel', () => {
  it('has the Postman tabs, in its order', () => {
    render(<Harness initial={newRequest()} />);
    const labels = ['Params', 'Authorization', 'Headers', 'Body', 'Scripts', 'Settings'];
    const buttons = labels.map((l) => screen.getAllByText(l)[0]);
    for (let i = 1; i < buttons.length; i++) {
      expect(buttons[i - 1].compareDocumentPosition(buttons[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it('opens Scripts on the first editor that has something in it', () => {
    expect(firstScriptTab(newRequest())).toBe('script-pre');
    expect(firstScriptTab(newRequest({ script: { req: '', res: 'x' } }))).toBe('script-post');
    expect(firstScriptTab(newRequest({ tests: 'pm.test()' }))).toBe('tests');
    expect(firstScriptTab(newRequest({ script: { req: 'a', res: '' }, tests: 'b' }))).toBe('script-pre');
  });

  it('switches the body type and keeps what was typed for the others', () => {
    let latest = newRequest({ method: 'POST' });
    latest = { ...latest, body: { ...latest.body, mode: 'xml', raw: '<a/>' } };
    render(<Harness initial={latest} tab="body" onRequest={(r) => { latest = r; }} />);
    expect(screen.getByRole('radio', { name: 'raw' }).getAttribute('aria-checked')).toBe('true');

    fireEvent.click(screen.getByRole('radio', { name: 'form-data' }));
    expect(latest.body.mode).toBe('multipart');
    expect(latest.body.raw).toBe('<a/>');

    // Back to raw: the language it was left on, not JSON.
    fireEvent.click(screen.getByRole('radio', { name: 'raw' }));
    expect(latest.body.mode).toBe('xml');
  });

  it('moves the body type with the arrow keys', () => {
    let latest = newRequest({ method: 'POST' });
    render(<Harness initial={latest} tab="body" onRequest={(r) => { latest = r; }} />);
    fireEvent.keyDown(screen.getByRole('radio', { name: 'none' }), { key: 'ArrowRight' });
    expect(latest.body.mode).toBe('multipart');
    fireEvent.keyDown(screen.getByRole('radio', { name: 'form-data' }), { key: 'ArrowLeft' });
    expect(latest.body.mode).toBe('none');
  });

  it('lists the headers Send adds, with an inherited auth counted and its value hidden', () => {
    const initial = newRequest({ auth: { ...newAuth(), type: 'inherit' } });
    render(<Harness initial={initial} tab="headers" auth={{ ...newAuth(), type: 'bearer', token: 'secret-token' }} />);
    expect(screen.queryByText('From Authorization')).toBeNull();
    fireEvent.click(screen.getByText('Show 2 headers added automatically'));
    expect(screen.getByText('From Authorization')).toBeTruthy();
    expect(document.body.textContent).not.toContain('secret-token');
  });

  it('says what an inherited auth resolves to', () => {
    const initial = newRequest({ auth: { ...newAuth(), type: 'inherit' } });
    const { unmount } = render(<Harness initial={initial} tab="auth" auth={{ ...newAuth(), type: 'basic' }} />);
    expect(screen.getByText(/uses Basic Auth from its parent/)).toBeTruthy();
    unmount();
    render(<Harness initial={initial} tab="auth" />);
    expect(screen.getByText(/have no auth, so none is sent/)).toBeTruthy();
  });
});
