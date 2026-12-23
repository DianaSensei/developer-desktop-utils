import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { Router, type Navigator } from 'react-router-dom';
import { useState } from 'react';
import { storageGet, storageRemove, storageSet } from '@/lib/persistentStore';
import { FeatureProvider } from '@/contexts/FeatureContext';
import { LocaleProvider } from '@/contexts/LocaleContext';
import { WorkspaceProvider, useWorkspaces } from '@/contexts/WorkspaceContext';
import { SplitViewProvider, useSplitView } from './SplitViewContext';

/**
 * React Router applies a navigation as a transition, after the state set in
 * the same handler. This router makes that gap explicit: `arrive()` lets the
 * URL catch up.
 */
let arrive: () => void = () => {};
function LateRouter({ children }: { children: React.ReactNode }) {
  const [path, setPath] = useState('/json');
  const go: Navigator['push'] = (to) => { arrive = () => setPath(typeof to === 'string' ? to : to.pathname ?? '/'); };
  return <Router location={path} navigator={{ createHref: String, push: go, replace: go, go: () => {} }}>{children}</Router>;
}

let split: NonNullable<ReturnType<typeof useSplitView>>;
let ws: ReturnType<typeof useWorkspaces>;
function Probe() {
  split = useSplitView()!;
  ws = useWorkspaces();
  return <span data-testid="panes">{split.view.panes.map((p, i) => `${p ?? '-'}${i === split.view.focus ? '*' : ''}`).join(' ')}</span>;
}
const panes = () => screen.getByTestId('panes').textContent;
/** Runs `fn`, checks the panes before the URL moves, then after. */
const step = (fn: () => void, expected: string) => {
  act(fn);
  expect(panes()).toBe(expected);
  act(() => arrive());
  expect(panes()).toBe(expected);
  const { workspaces: _, ...saved } = JSON.parse(storageGet('devtool-pane-layouts')!);
  expect(Object.values(saved as Record<string, { panes: (string | null)[] }>)[ws.active.id === 'w2' ? 1 : 0].panes)
    .toEqual(expected.replace(/\*/g, '').split(' ').map((p) => (p === '-' ? null : p)));
};

const view = (layout: string, list: string[]) => ({ layout, panes: list, focus: 0, zoomed: false, sizes: {} });
beforeEach(() => {
  arrive = () => {};
  storageRemove('devtool-recent-tools');
  storageSet('devtool-workspaces', JSON.stringify({
    workspaces: [
      { id: 'w1', name: 'One', toolIds: ['json', 'base64', 'unix-time'], activeToolId: 'json' },
      { id: 'w2', name: 'Two', toolIds: ['generator', 'base64'], activeToolId: 'generator' },
    ],
    activeId: 'w1',
  }));
  storageSet('devtool-pane-layouts', JSON.stringify({ w1: view('main', ['json', 'base64', 'unix-time']), w2: view('cols', ['generator', 'base64']) }));
  render(
    <LateRouter><LocaleProvider><FeatureProvider><WorkspaceProvider><SplitViewProvider><Probe /></SplitViewProvider></WorkspaceProvider></FeatureProvider></LocaleProvider></LateRouter>,
  );
});
afterEach(() => {
  cleanup();
  for (const k of ['devtool-workspaces', 'devtool-pane-layouts', 'devtool-recent-tools']) storageRemove(k);
});

describe('panes while the URL catches up', () => {
  it('closing the focused pane does not bring its tool back', () => {
    step(() => split.focusPane(1), 'json base64* unix-time');
    step(() => split.closePane(1), 'json* unix-time');
  });

  it('showing a tool in a pane, dropping one, and going back to one pane', () => {
    step(() => split.showIn('generator', 1), 'json generator* unix-time');
    step(() => split.openToSide('base64'), 'json generator base64*');
    step(() => split.setLayout('single'), 'base64*');
    step(() => split.openToSide('json', true), 'base64 json*');
  });

  it('switching workspace leaves both layouts as they were', () => {
    step(() => ws.switchWorkspace('w2'), 'generator* base64');
    step(() => ws.switchWorkspace('w1'), 'json* base64 unix-time');
  });

  it('a second change before the URL arrives wins', () => {
    act(() => split.focusPane(1));
    step(() => split.focusPane(2), 'json base64 unix-time*');
    act(() => split.focusPane(0));
    step(() => split.focusPane(2), 'json base64 unix-time*');
  });

  it('closing a tab gives its pane away only once', () => {
    act(() => ws.closeTool('json'));
    act(() => arrive());
    expect(panes()).toBe('base64* unix-time');
  });
});
