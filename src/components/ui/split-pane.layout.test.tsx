import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LocaleProvider } from '@/contexts/LocaleContext';
import { usePluginSdkFor } from '@/platform';
import { storageGet, storageRemove, storageSet } from '@/lib/persistentStore';
import { useSplitLayout } from '@/hooks/useSplitLayout';
import { PaneHeader } from './tool-layout';
import { SplitPane } from './split-pane';

function Tool() {
  const sdk = usePluginSdkFor('json');
  const layout = useSplitLayout(sdk, 40);
  return (
    <SplitPane
      direction="horizontal"
      {...layout}
      minPanePx={200}
      first={<div><PaneHeader label="in" /><input aria-label="field" /></div>}
      second={<div><PaneHeader label="out" /></div>}
    />
  );
}

const KEYS = ['split', 'splitStacked', 'arrange', 'solo'].map((k) => `devtool:json:layout:${k}`);
let size = { width: 1000, height: 600 };
beforeEach(() => {
  KEYS.forEach(storageRemove);
  size = { width: 1000, height: 600 };
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({
    ...size, top: 0, left: 0, right: size.width, bottom: size.height, x: 0, y: 0, toJSON: () => ({}),
  }) as DOMRect);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const show = () => render(<LocaleProvider><Tool /></LocaleProvider>);
const root = () => screen.getByText('in').closest('.flex-1.flex-row, .flex-1.flex-col')!;
const firstPane = () => root().children[0] as HTMLElement;
const button = (name: string) => screen.getByRole('button', { name });

describe('SplitPane with a remembered layout', () => {
  it('shows one pane alone, keeps the other mounted, and remembers it', () => {
    const view = show();
    fireEvent.change(screen.getByLabelText('field'), { target: { value: 'typed' } });
    const [, resultAlone] = screen.getAllByRole('button', { name: 'Show only this pane' });
    fireEvent.click(resultAlone);
    expect(firstPane().className).toContain('hidden');
    expect((screen.getByLabelText('field', { selector: 'input' }) as HTMLInputElement).value).toBe('typed');
    expect(screen.queryByRole('separator')).toBeNull();
    view.unmount();
    show();
    expect(firstPane().className).toContain('hidden');
    fireEvent.click(button('Show both panes'));
    expect(firstPane().className.split(' ')).not.toContain('hidden');
  });

  it('stacks on request and goes back to following the width', () => {
    show();
    fireEvent.click(button('Stack the panes'));
    expect(root().className).toContain('flex-col');
    expect(storageGet('devtool:json:layout:arrange')).toBe('"vertical"');
    fireEvent.click(button('Put the panes side by side'));
    expect(root().className).toContain('flex-row');
    // Side by side is what `auto` shows here, so it keeps adapting.
    expect(storageGet('devtool:json:layout:arrange')).toBe('"auto"');
  });

  it('a narrow pane stacks, unless it is too short for two rows', () => {
    size = { width: 500, height: 600 };
    const view = show();
    expect(root().className).toContain('flex-col');
    view.unmount();
    size = { width: 500, height: 220 };
    show();
    expect(root().className).toContain('flex-row');
  });

  it('a small window does not overwrite the saved size', () => {
    storageSet('devtool:json:layout:split', '25');
    size = { width: 600, height: 600 };
    show();
    expect(firstPane().style.flexBasis).toBe(`${(200 / 600) * 100}%`);
    expect(storageGet('devtool:json:layout:split')).toBe('25');
  });

  it('the divider works from the keyboard and resets to the tool’s own default', () => {
    show();
    const bar = screen.getByRole('separator');
    fireEvent.keyDown(bar, { key: 'ArrowRight' });
    expect(firstPane().style.flexBasis).toBe('45%');
    fireEvent.doubleClick(bar);
    expect(firstPane().style.flexBasis).toBe('40%');
  });

  it('drags with the pointer', () => {
    show();
    const bar = screen.getByRole('separator');
    fireEvent.pointerDown(bar, { button: 0, clientX: 400 });
    fireEvent.pointerMove(bar, { clientX: 700 });
    fireEvent.pointerUp(bar, { clientX: 700 });
    fireEvent.pointerMove(bar, { clientX: 300 });
    expect(firstPane().style.flexBasis).toBe('70%');
  });

  it('offers nothing to a split that does not remember its layout', () => {
    render(<LocaleProvider><SplitPane direction="horizontal" first={<PaneHeader label="in" />} second={<PaneHeader label="out" />} /></LocaleProvider>);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });
});
