import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, renderHook } from '@testing-library/react';
import { AppConfigProvider } from '@/contexts/AppConfigContext';
import { useLiveConnections } from '@/lib/liveConnections';
import { createPluginSdk, getPlugin, PLUGIN_MAP, pluginBridges } from '@/platform';
import { useLiveConnection, usePluginConfig, usePluginMcpBridgeActive } from '@/platform/services';

const apiClient = createPluginSdk(getPlugin('api-client')!);

afterEach(cleanup);

describe('usePluginConfig', () => {
  it('trả về cấu hình app, chỉ đọc', () => {
    const { result } = renderHook(() => usePluginConfig(), {
      wrapper: ({ children }) => <AppConfigProvider>{children}</AppConfigProvider>,
    });
    expect(result.current.editor.historyDebounceMs).toBeTypeOf('number');
  });
});

describe('useLiveConnection', () => {
  it('lấy id từ SDK, không phải từ chuỗi viết tay', () => {
    function Probe({ connected }: { connected: boolean }) {
      useLiveConnection(apiClient, connected);
      return null;
    }
    function Readout() {
      return <span data-testid="live">{useLiveConnections().join(',')}</span>;
    }

    const { rerender, getByTestId } = render(
      <>
        <Probe connected />
        <Readout />
      </>,
    );
    expect(getByTestId('live').textContent).toContain('api-client');

    rerender(
      <>
        <Probe connected={false} />
        <Readout />
      </>,
    );
    expect(getByTestId('live').textContent).not.toContain('api-client');
  });

  it('KHÔNG tắt cờ khi unmount — kết nối sống ở phía Rust, không ở component', () => {
    function Probe() {
      useLiveConnection(apiClient, true);
      return null;
    }
    const view = render(<Probe />);
    view.unmount();

    const { result } = renderHook(() => useLiveConnections());
    expect(result.current).toContain('api-client');

    // Reset for the next case.
    render(<ProbeOff />);
    function ProbeOff() {
      useLiveConnection(apiClient, false);
      return null;
    }
  });
});

describe('usePluginMcpBridgeActive', () => {
  it('tool có sẵn không tự mở bridge: bridge của nó nằm ở gốc app', () => {
    const { result } = renderHook(() => usePluginMcpBridgeActive(apiClient));
    expect(result.current).toBe(false);
    expect(pluginBridges.snapshot().size).toBe(0);
  });

  it('plugin đã cài có MCP: màn hình của nó tự trả lời, và báo lại khi đóng', () => {
    const manifest = { ...getPlugin('qrcode')!, id: 'demo-plugin', group: 'url', permissions: ['native' as const], commands: ['mcp_'] };
    PLUGIN_MAP.set('demo-plugin', manifest);
    try {
      const sdk = createPluginSdk(manifest);
      const first = renderHook(() => usePluginMcpBridgeActive(sdk));
      const second = renderHook(() => usePluginMcpBridgeActive(sdk));
      expect(first.result.current).toBe(true);
      expect(pluginBridges.snapshot().get('demo-plugin')).toBe('screen');
      first.unmount();
      expect(pluginBridges.snapshot().get('demo-plugin')).toBe('screen');
      second.unmount();
      expect(pluginBridges.snapshot().has('demo-plugin')).toBe(false);
    } finally {
      PLUGIN_MAP.delete('demo-plugin');
    }
  });
});
