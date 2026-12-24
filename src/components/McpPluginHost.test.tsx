import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { Puzzle } from 'lucide-react';
import { FeatureProvider } from '@/contexts/FeatureContext';
import { useMcpAccess } from '@/hooks/useMcpAccess';
import { PLUGINS, pluginBridges, type PluginRecord } from '@/platform';
import { storageRemove } from '@/lib/persistentStore';
import { McpPluginHost } from './McpPluginHost';

const plugins = PLUGINS as PluginRecord[];
const mounted = vi.fn();
const unmounted = vi.fn();

function add(id: string, loadMcpBridge: PluginRecord['loadMcpBridge']) {
  plugins.push({
    id, group: 'url', label: id, icon: Puzzle, description: id, keywords: [], route: `/installed/url/${id}`, order: 1, defaultEnabled: true,
    experimental: false, fullHeight: true, permissions: ['native'], commands: ['mcp_'], sdk: '^1.0.0',
    load: async () => () => null, component: () => null, loadMcpBridge,
  });
}
async function bridgeModule() {
  const { useEffect } = await import('react');
  return function Bridge() {
    useEffect(() => { mounted(); return () => { unmounted(); }; }, []);
    return null;
  };
}

let access: ReturnType<typeof useMcpAccess>;
const Probe = () => { access = useMcpAccess(); return null; };
const show = async () => {
  render(<FeatureProvider><McpPluginHost /><Probe /></FeatureProvider>);
  await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
};

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  plugins.splice(0, plugins.length, ...plugins.filter((p) => p.group === 'core'));
  storageRemove('devtool-mcp-tool-enabled');
  mounted.mockClear();
  unmounted.mockClear();
  vi.restoreAllMocks();
});

describe('McpPluginHost', () => {
  it('answers for a closed plugin, steps aside for its screen and comes back after it', async () => {
    add('demo', bridgeModule);
    await show();
    expect(mounted).toHaveBeenCalledTimes(1);
    expect(pluginBridges.snapshot().get('demo')).toBe('background');
    let close = () => {};
    await act(async () => { close = pluginBridges.screenMounted('demo'); });
    expect(unmounted).toHaveBeenCalledTimes(1);
    expect(pluginBridges.snapshot().get('demo')).toBe('screen');
    await act(async () => { close(); });
    expect(mounted).toHaveBeenCalledTimes(2);
  });

  it('does not load a plugin that the user switched off for MCP', async () => {
    const load = vi.fn(bridgeModule);
    add('demo', load);
    render(<Probe />);
    act(() => access.setAccess('demo', 'off'));
    await show();
    expect(load).not.toHaveBeenCalled();
    await act(async () => { access.setAccess('demo', 'read'); });
    expect(mounted).toHaveBeenCalledTimes(1);
  });

  it('tells an older plugin apart from one that is broken', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    add('old', async () => null);
    add('broken', async () => { throw new Error('checksum'); });
    add('throws', async () => () => { throw new Error('render'); });
    await show();
    const states = pluginBridges.snapshot();
    expect([states.get('old'), states.get('broken'), states.get('throws')]).toEqual(['needs-update', 'failed', 'failed']);
  });
});
