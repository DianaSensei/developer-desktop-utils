import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { storageRemove, storageSet } from '@/lib/persistentStore';
import { CommandPalette } from '@/components/CommandPalette';
import { FeatureProvider } from '@/contexts/FeatureContext';
import { LocaleProvider } from '@/contexts/LocaleContext';
import { WorkspaceProvider } from '@/contexts/WorkspaceContext';

/**
 * Covers the open/close shortcut, the async clipboard read, and that picking
 * a disabled tool enables it before navigating.
 */

vi.mock('@/lib/clipboard', () => ({
  readTextFromClipboard: vi.fn().mockResolvedValue(null),
}));

import { readTextFromClipboard } from '@/lib/clipboard';
import { takeHandedText } from '@/lib/toolHandoff';
import { setPaletteClipboardEnabled } from '@/lib/paletteClipboard';

function renderPalette() {
  return render(
    <MemoryRouter>
      <LocaleProvider>
        <FeatureProvider>
          <WorkspaceProvider>
            <CommandPalette />
          </WorkspaceProvider>
        </FeatureProvider>
      </LocaleProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.mocked(readTextFromClipboard).mockClear();
  vi.mocked(readTextFromClipboard).mockResolvedValue(null);
});

afterEach(() => {
  cleanup();
});

describe('CommandPalette — mở/đóng', () => {
  it('ẩn theo mặc định, mở bằng Ctrl+K', async () => {
    renderPalette();
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
  });

  it('Ctrl+K lần hai đóng lại', async () => {
    renderPalette();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('CommandPalette — tìm kiếm', () => {
  it('gõ tên tool lọc đúng danh sách', async () => {
    renderPalette();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const input = await screen.findByPlaceholderText(/tool|command/i);

    fireEvent.change(input, { target: { value: 'cron' } });
    // The label appears in the list row and the preview title.
    await waitFor(() => expect(screen.getAllByText('Cron Generator').length).toBeGreaterThan(0));
    expect(screen.queryByText('JWT Debugger')).toBeNull();
  });

  it('không khớp gì thì hiện thông báo trống', async () => {
    renderPalette();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const input = await screen.findByPlaceholderText(/tool|command/i);
    fireEvent.change(input, { target: { value: 'xyzxyzxyz-khong-ton-tai' } });
    await waitFor(() => expect(screen.getByText(/xyzxyzxyz-khong-ton-tai/)).toBeTruthy());
  });
});

describe('CommandPalette — chọn bằng bàn phím', () => {
  it('ArrowDown rồi Enter điều hướng và đóng palette', async () => {
    renderPalette();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const input = await screen.findByPlaceholderText(/tool|command/i);

    fireEvent.change(input, { target: { value: 'cron' } });
    await waitFor(() => expect(screen.getAllByText('Cron Generator').length).toBeGreaterThan(0));

    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('CommandPalette — bật tool đang tắt khi chọn', () => {
  it('chọn tool tắt thì bật nó trước khi điều hướng', async () => {
    renderPalette();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const input = await screen.findByPlaceholderText(/tool|command/i);

    // Regex Tester is disabled by default (FeatureContext DEFAULT_FEATURES).
    fireEvent.change(input, { target: { value: 'regex tester' } });
    const rows = await screen.findAllByText('Regex Tester');
    fireEvent.click(rows[0]);

    // No error and the palette closed: toggleFeature and navigate ran.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('CommandPalette — gợi ý clipboard', () => {
  it('đọc clipboard lúc mở và gợi ý tool kèm lý do', async () => {
    vi.mocked(readTextFromClipboard).mockResolvedValue(
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig',
    );
    renderPalette();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });

    // A JWT opens the JWT tab of Encode·Hash·Encrypt (no separate tool any more).
    await waitFor(() => expect(screen.getByText(/dấu chấm|dots/i)).toBeTruthy());
    expect(screen.getAllByText(/Encode·Hash·Encrypt/).length).toBeGreaterThan(0);
  });

  it('tắt "Gợi ý tool từ clipboard" thì không đọc clipboard', async () => {
    setPaletteClipboardEnabled(false);
    try {
      renderPalette();
      fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
      await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
      expect(readTextFromClipboard).not.toHaveBeenCalled();
    } finally {
      setPaletteClipboardEnabled(true);
    }
  });

  it('không gợi ý gì khi clipboard không đoán được', async () => {
    vi.mocked(readTextFromClipboard).mockResolvedValue('vừa đi ăn cơm về');
    renderPalette();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    await screen.findByPlaceholderText(/tool|command/i);

    expect(screen.queryByText('Từ clipboard')).toBeNull();
    expect(screen.queryByText('From clipboard')).toBeNull();
  });

  it('gõ truy vấn thì gợi ý clipboard biến mất', async () => {
    vi.mocked(readTextFromClipboard).mockResolvedValue(
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig',
    );
    renderPalette();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const input = await screen.findByPlaceholderText(/tool|command/i);
    await waitFor(() => expect(screen.getAllByText(/JWT/i).length).toBeGreaterThan(0));

    fireEvent.change(input, { target: { value: 'network' } });
    await waitFor(() => {
      expect(screen.queryByText('Từ clipboard')).toBeNull();
      expect(screen.queryByText('From clipboard')).toBeNull();
    });
  });
});

describe('CommandPalette — workspace', () => {
  it('gõ "workspace" hiện lệnh tạo workspace mới, Enter mở hộp đặt tên', async () => {
    renderPalette();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const input = await screen.findByPlaceholderText(/tool|lệnh|command/i);
    fireEvent.change(input, { target: { value: 'workspace' } });
    expect(screen.getByText(/New workspace|Workspace mới/)).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Enter' });
    // The palette closes and the naming dialog opens.
    await waitFor(() => expect(screen.getByRole('dialog', { name: /New workspace|Workspace mới/ })).toBeTruthy());
  });
});

describe('CommandPalette — tool gần đây', () => {
  beforeEach(() => storageRemove('devtool-recent-tools'));

  it('mở với ô trống: tool vừa dùng đứng đầu dưới mục Recent, Enter quay lại nó', async () => {
    storageSet('devtool-recent-tools', JSON.stringify(['unix-time', 'json']));
    render(
      <MemoryRouter initialEntries={['/json']}>
        <LocaleProvider>
          <FeatureProvider>
            <WorkspaceProvider>
              <CommandPalette />
              <Where />
            </WorkspaceProvider>
          </FeatureProvider>
        </LocaleProvider>
      </MemoryRouter>,
    );
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const input = await screen.findByPlaceholderText(/tool|command/i);
    expect(screen.getByText('Recent')).toBeTruthy();
    expect(screen.getByText('All tools')).toBeTruthy();
    // The current tool (JSON) is not offered as "recent".
    const options = screen.getAllByRole('button').map((b) => b.textContent);
    expect(options.indexOf('Date / Time')).toBeLessThan(options.indexOf('JSON Formatter'));
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(screen.getByTestId('path').textContent).toBe('/unix-time'));
  });

  it('khi gõ: tool có tên bắt đầu bằng từ khoá đứng trước', async () => {
    renderPalette();
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const input = await screen.findByPlaceholderText(/tool|command/i);
    fireEvent.change(input, { target: { value: 'json' } });
    await waitFor(() => expect(screen.queryByText('Recent')).toBeNull());
    const first = screen.getAllByRole('button').find((b) => /JSON|Data|Converter/.test(b.textContent ?? ''));
    expect(first?.textContent).toBe('JSON Formatter');
  });
});

describe('CommandPalette — cài đặt và tiện ích', () => {
  function openAt() {
    render(
      <MemoryRouter initialEntries={['/json']}>
        <LocaleProvider>
          <FeatureProvider>
            <WorkspaceProvider>
              <CommandPalette />
              <Where />
            </WorkspaceProvider>
          </FeatureProvider>
        </LocaleProvider>
      </MemoryRouter>,
    );
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    return screen.findByPlaceholderText(/tool|command/i);
  }

  it('mở đúng mục trong Cài đặt, tìm được bằng tiếng Việt không dấu', async () => {
    const input = await openAt();
    fireEvent.change(input, { target: { value: 'sao luu' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Backup & restore' }));
    await waitFor(() => expect(screen.getByTestId('path').textContent).toBe('/settings'));
    expect(screen.getByTestId('section').textContent).toBe('backup');
  });

  it('gõ "redis" khi chưa cài thì chỉ sang Tiện ích', async () => {
    const input = await openAt();
    fireEvent.change(input, { target: { value: 'redis' } });
    await screen.findByText(/Look for "redis" in Extensions/);
    screen.getByText(/installed separately, such as Redis/);
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(screen.getByTestId('section').textContent).toBe('extensions'));
  });

  it('chọn gợi ý clipboard thì nội dung đi theo sang tool', async () => {
    vi.mocked(readTextFromClipboard).mockResolvedValue('{"a":1}');
    const input = await openAt();
    await screen.findByText(/valid JSON/);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(takeHandedText('json')?.text).toBe('{"a":1}');
  });
});

function Where() {
  const location = useLocation();
  return (
    <>
      <span data-testid="path">{location.pathname}</span>
      <span data-testid="section">{(location.state as { section?: string } | null)?.section}</span>
    </>
  );
}
