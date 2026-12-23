import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Link, useLocation, useSearchParams } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { storageRemove } from '@/lib/persistentStore';
import { FeatureProvider } from '@/contexts/FeatureContext';
import { LocaleProvider } from '@/contexts/LocaleContext';
import { WorkspaceProvider } from '@/contexts/WorkspaceContext';
import { SplitViewProvider } from '@/contexts/SplitViewContext';
import { useToolActiveRef } from '@/contexts/ToolActivityContext';
import { ToolHeaderActions } from './ToolHeaderActions';
import { SplitToggle } from './LayoutMenu';
import { WorkspaceBar } from './WorkspaceBar';
import { ToolHost, type HostedTool } from './ToolHost';

/** A tool with throwaway state (a counter), a window shortcut and a header action. */
function makeTool(name: string, keyLog: string[]) {
  return function FakeTool() {
    const [count, setCount] = useState(0);
    const [params] = useSearchParams();
    const activeRef = useToolActiveRef();
    useEffect(() => {
      const onKey = (e: KeyboardEvent) => {
        if (activeRef.current && e.key === 'F9') keyLog.push(name);
      };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, [activeRef]);
    return (
      <div>
        <button type="button" onClick={() => setCount((c) => c + 1)}>{`${name} clicks ${count}`}</button>
        <span>{`${name} tab=${params.get('tab') ?? ''}`}</span>
        <ToolHeaderActions><span>{`${name} action`}</span></ToolHeaderActions>
      </div>
    );
  };
}

const keyLog: string[] = [];
const TOOLS: HostedTool[] = [
  { featureId: 'json', label: 'JSON Formatter', path: '/json', component: makeTool('json', keyLog), fullHeight: true },
  { featureId: 'unix-time', label: 'Date / Time', path: '/unix-time', component: makeTool('time', keyLog), fullHeight: true },
  { featureId: 'base64', label: 'Encode', path: '/base64', component: makeTool('b64', keyLog), fullHeight: true },
  { featureId: 'settings', label: 'Settings', path: '/settings', component: () => <span>settings screen</span>, fullHeight: true },
];

function Where() {
  const l = useLocation();
  return <span data-testid="path">{l.pathname + l.search}</span>;
}

function Harness({ start = '/json' }: { start?: string }) {
  return (
    <MemoryRouter initialEntries={[start]}>
      <LocaleProvider>
        <FeatureProvider>
          <WorkspaceProvider>
            <SplitViewProvider>
              <div id="tool-header-actions" data-testid="header" />
              <Link to="/json">go json</Link>
              <Link to="/unix-time">go time</Link>
              <Link to="/base64?tab=jwt">go b64 jwt</Link>
              <Link to="/base64">go b64</Link>
              <Link to="/settings">go settings</Link>
              <WorkspaceBar />
              <SplitToggle />
              <Where />
              <ToolHost tools={TOOLS} fallback={<span>redirect</span>} />
            </SplitViewProvider>
          </WorkspaceProvider>
        </FeatureProvider>
      </LocaleProvider>
    </MemoryRouter>
  );
}

const path = () => screen.getByTestId('path').textContent;

beforeEach(() => {
  for (const k of ['devtool-workspaces', 'devtool-split-view', 'devtool-pane-layouts', 'devtool-recent-tools']) storageRemove(k);
  keyLog.length = 0;
});
afterEach(() => cleanup());

describe('ToolHost — keep alive', () => {
  it('a tab keeps its state when you switch away and back', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('json clicks 0'));
    fireEvent.click(screen.getByText('go time'));
    expect(screen.getByText('json clicks 1').closest('section')!.className).toContain('hidden');
    fireEvent.click(screen.getByText('go json'));
    expect(screen.getByText('json clicks 1')).toBeTruthy();
  });

  it('only the tool in front gets window shortcuts and the header slot', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('go time'));
    fireEvent.keyDown(window, { key: 'F9' });
    expect(keyLog).toEqual(['time']);
    expect(within(screen.getByTestId('header')).getByText('time action')).toBeTruthy();
    expect(within(screen.getByTestId('header')).queryByText('json action')).toBeNull();
  });

  it('a background tool keeps its own URL, and comes back with its query', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('go b64 jwt'));
    expect(screen.getByText('b64 tab=jwt')).toBeTruthy();
    fireEvent.click(screen.getByText('go json'));
    // Still reads its own ?tab while hidden.
    expect(screen.getByText('b64 tab=jwt')).toBeTruthy();
    fireEvent.click(screen.getByText('go b64'));
    expect(path()).toBe('/base64?tab=jwt');
  });

  it('a path that is no tool falls through to the redirects', () => {
    render(
      <MemoryRouter initialEntries={['/nope']}>
        <LocaleProvider><FeatureProvider><WorkspaceProvider><SplitViewProvider>
          <ToolHost tools={TOOLS} fallback={<span>redirect</span>} />
        </SplitViewProvider></WorkspaceProvider></FeatureProvider></LocaleProvider>
      </MemoryRouter>,
    );
    expect(screen.getByText('redirect')).toBeTruthy();
  });
});

describe('ToolHost — split view', () => {
  it('⌘\\ / Ctrl+\\ shows the last used tab beside this one; focus follows the click', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('go time'));
    fireEvent.keyDown(window, { code: 'Backslash', key: '\\', ctrlKey: true });
    const left = document.querySelector('[data-pane-slot="0"]')!;
    const right = document.querySelector('[data-pane-slot="1"]')!;
    expect(within(left as HTMLElement).getByText(/time clicks/)).toBeTruthy();
    expect(within(right as HTMLElement).getByText(/json clicks/)).toBeTruthy();
    expect(path()).toBe('/json');
    fireEvent.keyDown(window, { key: 'F9' });
    expect(keyLog).toEqual(['json']);

    fireEvent.pointerDown(left);
    expect(path()).toBe('/unix-time');
    fireEvent.keyDown(window, { key: 'F9' });
    expect(keyLog).toEqual(['json', 'time']);
    // Both stay mounted and visible: no state lost.
    fireEvent.click(within(right as HTMLElement).getByText('json clicks 0'));
    expect(within(right as HTMLElement).getByText('json clicks 1')).toBeTruthy();
  });

  it('opening another tool replaces the focused pane only; the header button closes the split', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('go time'));
    fireEvent.click(screen.getByText('go b64'));
    fireEvent.click(screen.getByRole('button', { name: 'Split view' }));
    // Right pane = last used other tab (time), focused.
    expect(within(document.querySelector('[data-pane-slot="1"]') as HTMLElement).getByText(/time clicks/)).toBeTruthy();
    fireEvent.click(screen.getByText('go json'));
    expect(within(document.querySelector('[data-pane-slot="1"]') as HTMLElement).getByText(/json clicks/)).toBeTruthy();
    expect(within(document.querySelector('[data-pane-slot="0"]') as HTMLElement).getByText(/b64 clicks/)).toBeTruthy();
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Close split view' })); });
    expect(document.querySelector('[data-pane-slot="1"]')).toBeNull();
    expect(path()).toBe('/json');
  });
});

const pane = (slot: number) => document.querySelector<HTMLElement>(`[data-pane-slot="${slot}"]`)!;
const shownTools = () => [...document.querySelectorAll<HTMLElement>('[data-pane-slot]')]
  .sort((a, b) => Number(a.dataset.paneSlot) - Number(b.dataset.paneSlot))
  .map((el) => /(json|time|b64) clicks/.exec(el.textContent ?? '')?.[1] ?? 'empty');
const choose = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'Choose a layout' }));
  fireEvent.click(screen.getByRole('menuitemradio', { name }));
};
const tab = (name: RegExp) => screen.getAllByRole('tab').find((el) => el.dataset.tabId && name.test(el.textContent ?? ''))!;

describe('ToolHost — layouts', () => {
  it('three panes take the open tabs; the focused tool stays where it is', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('go time'));
    fireEvent.click(screen.getByText('go b64'));
    fireEvent.click(screen.getByText('b64 clicks 0'));
    choose('Main + two');
    expect(shownTools()).toEqual(['b64', 'time', 'json']);
    expect(path()).toBe('/base64');
    expect(screen.getByText('b64 clicks 1')).toBeTruthy();
  });

  it('an empty pane offers tools and takes the next one opened', () => {
    render(<Harness />);
    choose('Two rows');
    expect(shownTools()).toEqual(['json', 'empty']);
    fireEvent.click(screen.getByText('go time'));
    expect(shownTools()).toEqual(['json', 'time']);
    expect(path()).toBe('/unix-time');
  });

  it('closing a pane, or the tab in it, leaves the others', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('go time'));
    fireEvent.click(screen.getByText('go b64'));
    choose('Main + two');
    fireEvent.click(within(tab(/Date/)).getByRole('button'));
    expect(shownTools()).toEqual(['b64', 'json']);
    fireEvent.click(within(pane(0)).getByRole('button', { name: /^Close Encode/ }));
    expect(shownTools()).toEqual(['json']);
    expect(path()).toBe('/json');
  });

  it('one pane can be shown alone, with the others one click away', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('go time'));
    choose('Two columns');
    fireEvent.keyDown(window, { code: 'Backslash', key: '|', ctrlKey: true, shiftKey: true });
    expect(shownTools()).toEqual(['time']);
    fireEvent.click(within(screen.getByRole('tablist', { name: 'Panes' })).getByRole('tab', { name: 'JSON Formatter' }));
    expect(shownTools()).toEqual(['json']);
    fireEvent.click(screen.getByRole('button', { name: 'Show all panes' }));
    expect(shownTools()).toEqual(['time', 'json']);
  });

  it('F6 moves to the next pane', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('go time'));
    choose('Two columns');
    expect(path()).toBe('/unix-time');
    fireEvent.keyDown(window, { code: 'F6', key: 'F6' });
    expect(path()).toBe('/json');
    fireEvent.keyDown(window, { code: 'F6', key: 'F6', shiftKey: true });
    expect(path()).toBe('/unix-time');
  });

  it('Settings covers the panes and leaves them as they were', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('go time'));
    choose('Two columns');
    fireEvent.click(screen.getByText('go settings'));
    expect(screen.getByText('settings screen').closest('section')!.className.split(' ')).not.toContain('hidden');
    expect(shownTools()).toEqual([]);
    fireEvent.click(tab(/JSON/));
    expect(shownTools()).toEqual(['time', 'json']);
  });

  it('⌘\\ brings the last layout back with its tools', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('go time'));
    fireEvent.click(screen.getByText('go b64'));
    choose('Three columns');
    const split = () => fireEvent.keyDown(window, { code: 'Backslash', key: '\\', ctrlKey: true });
    split();
    expect(shownTools()).toEqual(['b64']);
    split();
    expect(shownTools()).toEqual(['b64', 'time', 'json']);
  });

  it('each workspace keeps its own layout', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('go time'));
    choose('Two columns');
    fireEvent.click(screen.getByRole('button', { name: /Switch workspace/ }));
    fireEvent.click(screen.getByText('New workspace…'));
    fireEvent.submit(screen.getByRole('textbox').closest('form')!);
    expect(shownTools()).toEqual(['time']);
    const go = (n: number) => fireEvent.keyDown(window, { key: String(n), code: `Digit${n}`, ctrlKey: true, altKey: true });
    go(1);
    expect(shownTools()).toEqual(['time', 'json']);
    go(2);
    expect(shownTools()).toEqual(['time']);
  });

  it('the layout survives a restart', () => {
    const first = render(<Harness />);
    fireEvent.click(screen.getByText('go time'));
    choose('Two rows');
    first.unmount();
    render(<Harness start="/unix-time" />);
    expect(shownTools()).toEqual(['time', 'json']);
  });

  it('a tab dropped near an edge splits the work area there', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('go time'));
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 1000, height: 800, top: 0, left: 0, right: 1000, bottom: 800, x: 0, y: 0, toJSON: () => ({}),
    } as DOMRect);
    const at = document.elementFromPoint;
    document.elementFromPoint = () => null;
    try {
      fireEvent.pointerDown(tab(/JSON/), { button: 0, clientX: 500, clientY: 5 });
      fireEvent.pointerMove(window, { clientX: 500, clientY: 780 });
      fireEvent.pointerUp(window, { clientX: 500, clientY: 780 });
    } finally {
      document.elementFromPoint = at;
      rect.mockRestore();
    }
    expect(shownTools()).toEqual(['time', 'json']);
    expect(path()).toBe('/json');
    expect(pane(1).style.top).toBe('50%');
  });
});
