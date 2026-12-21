import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const copy = vi.fn(async (_text: string) => true);
vi.mock('@/lib/clipboard', () => ({ copyToClipboard: (text: string) => copy(text) }));

import { AppConfigProvider } from '@/contexts/AppConfigContext';
import { LocaleProvider } from '@/contexts/LocaleContext';
import { CommandEntry } from './ResponsePanel';

const show = (text: string) => render(<AppConfigProvider><LocaleProvider><CommandEntry text={text} /></LocaleProvider></AppConfigProvider>);

const text = "# Native engine. It also adds Host, Accept, Accept-Encoding and Content-Length unless set above.\ncurl -L --max-redirs 5 \\\n  -H 'Cookie: sid=1' \\\n  --url https://api.test/x";

describe('CommandEntry', () => {
  it('shows the notes and the command', () => {
    const { container } = show(text);
    expect(container.textContent).toContain('# Native engine.');
    expect(container.textContent).toContain("-H 'Cookie: sid=1'");
  });

  it('mutes the # notes and not the command', () => {
    const { container } = show(text);
    const lines = Array.from(container.querySelectorAll('pre span'));
    expect(lines[0].className).toContain('text-fg-mute');
    expect(lines[1].className).toContain('text-fg');
    expect(lines[1].className).not.toContain('text-fg-mute');
  });

  it('copies the runnable lines only', async () => {
    show(text);
    fireEvent.click(screen.getByRole('button'));
    await waitFor(() => expect(copy).toHaveBeenCalled());
    const copied = copy.mock.calls[0][0];
    expect(copied.startsWith('curl -L')).toBe(true);
    expect(copied).not.toContain('# Native');
  });
});
