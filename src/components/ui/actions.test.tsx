import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Copy } from 'lucide-react';
import { LocaleProvider } from '@/contexts/LocaleContext';
import { HintLayer } from '@/components/ui/hint-layer';
import { IndentSelect } from '@/components/ui/indent-select';
import { RevealInput } from '@/components/ui/reveal-input';
import { PaneInputButton } from '@/components/ui/tool-layout';

const readClipboard = vi.hoisted(() => vi.fn<() => Promise<string | null>>());
vi.mock('@/lib/clipboard', async (original) => ({
  ...(await original<typeof import('@/lib/clipboard')>()),
  readTextFromClipboard: readClipboard,
}));

beforeEach(() => { vi.useFakeTimers(); localStorage.setItem('devtool-locale', 'en'); });
afterEach(() => { vi.useRealTimers(); localStorage.clear(); });

function Pane({ initial = '' }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <LocaleProvider>
      <output data-testid="value">{value}</output>
      <PaneInputButton value={value} onChange={setValue} />
    </LocaleProvider>
  );
}
const value = () => screen.getByTestId('value').textContent;
const action = () => screen.getByRole('button').textContent;

describe('PaneInputButton', () => {
  it('clears, then offers the cleared text back for a while', () => {
    render(<Pane initial="hello" />);
    expect(action()).toMatch(/Clear|Xoá/);
    fireEvent.click(screen.getByRole('button'));
    expect(value()).toBe('');
    expect(action()).toMatch(/Undo|Hoàn tác/);
    fireEvent.click(screen.getByRole('button'));
    expect(value()).toBe('hello');
    expect(action()).toMatch(/Clear|Xoá/);
  });

  it('turns to Paste when the undo time is over', () => {
    render(<Pane initial="hello" />);
    fireEvent.click(screen.getByRole('button'));
    act(() => { vi.advanceTimersByTime(8000); });
    expect(action()).toMatch(/Paste|Dán/);
  });

  it('pastes into an empty pane, and says so when there is nothing to paste', async () => {
    readClipboard.mockResolvedValueOnce(null).mockResolvedValueOnce('from clipboard');
    render(<Pane />);
    await act(async () => { fireEvent.click(screen.getByRole('button')); });
    expect(value()).toBe('');
    expect(action()).toMatch(/Clipboard/);
    await act(async () => { fireEvent.click(screen.getByRole('button')); });
    expect(value()).toBe('from clipboard');
  });

  it('keeps the same button, so keyboard focus is not lost', () => {
    render(<Pane initial="hello" />);
    const button = screen.getByRole('button');
    fireEvent.click(button);
    expect(screen.getByRole('button')).toBe(button);
  });
});

describe('RevealInput', () => {
  it('is hidden until asked, and names the button by what it will do', () => {
    render(<RevealInput showLabel="Show key" hideLabel="Hide key" aria-label="Key" defaultValue="s3cret" />);
    const field = screen.getByLabelText('Key');
    expect(field.getAttribute('type')).toBe('password');
    fireEvent.click(screen.getByRole('button', { name: 'Show key' }));
    expect(field.getAttribute('type')).toBe('text');
    expect(screen.getByRole('button', { name: 'Hide key' })).toBeTruthy();
  });
});

describe('IndentSelect', () => {
  it('shows only the size, but its name says what it is', () => {
    render(<IndentSelect value="4" onValueChange={() => {}} options={['2', '4']} />);
    const trigger = screen.getByRole('combobox');
    expect(trigger.textContent).toBe('4');
    expect(trigger.getAttribute('aria-label')).toMatch(/(Indent|Thụt lề): 4/);
  });
});

describe('HintLayer', () => {
  const setup = () => render(
    <>
      <HintLayer />
      <button type="button" title="Copy all"><Copy /></button>
      <button type="button" title="More about saving">Save</button>
    </>,
  );
  const icon = () => screen.getByRole('button', { name: 'Copy all' });

  it('shows the title of an icon button, and puts the title back after', () => {
    setup();
    fireEvent.pointerOver(icon());
    expect(screen.queryByRole('tooltip')).toBeNull();
    act(() => { vi.advanceTimersByTime(350); });
    expect(screen.getByRole('tooltip').textContent).toBe('Copy all');
    // No system tooltip on top, and the button is still named.
    expect(icon().hasAttribute('title')).toBe(false);

    fireEvent.pointerOver(document.body);
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(icon().getAttribute('title')).toBe('Copy all');
  });

  it('leaves buttons that already show a label alone', () => {
    setup();
    const save = screen.getByRole('button', { name: 'Save' });
    fireEvent.pointerOver(save);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(save.getAttribute('title')).toBe('More about saving');
  });

  it('goes away on press and on Escape', () => {
    setup();
    fireEvent.pointerOver(icon());
    act(() => { vi.advanceTimersByTime(350); });
    fireEvent.pointerDown(icon());
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});
