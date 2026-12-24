// Keeps installed plugins answering MCP calls while their screens are closed.
//
// A plugin's bundle can export `McpBridge`, a component without UI that
// registers and answers its MCP tools. It is mounted here whenever the
// plugin's own screen is not: the screen answers itself while it is open
// (usePluginMcpBridgeActive), so there is one listener at a time. Nothing
// connects anywhere by being mounted; the plugin's service starts with the
// first call.

import { Component, useEffect, useState, useSyncExternalStore, type ComponentType, type ReactNode } from 'react';
import { mcpPlugins, pluginBridges } from '@/platform';
import type { PluginRecord } from '@/platform';
import { useFeatures } from '@/contexts/FeatureContext';
import { useMcpAccess, useMcpEnabled } from '@/hooks/useMcpAccess';

/** Lets the first screen come up before the plugins' code is loaded. A call
 *  that arrives earlier waits (STARTUP_GRACE in mcp_bridge.rs). */
const START_DELAY_MS = 1000;

export function McpPluginHost() {
  const { enabled } = useMcpEnabled();
  const { accessOf } = useMcpAccess();
  const { isFeatureEnabled } = useFeatures();
  const states = useSyncExternalStore(pluginBridges.subscribe, pluginBridges.snapshot);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), START_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  if (!ready || !enabled) return null;
  return mcpPlugins()
    .filter((p) => p.loadMcpBridge && isFeatureEnabled(p.id) && accessOf(p.id) !== 'off' && states.get(p.id) !== 'screen')
    .map((p) => <BackgroundBridge key={p.id} plugin={p} />);
}

function BackgroundBridge({ plugin }: { plugin: PluginRecord }) {
  const [Bridge, setBridge] = useState<ComponentType | null>(null);
  useEffect(() => {
    let gone = false;
    plugin.loadMcpBridge!().then(
      (component) => {
        if (gone) return;
        pluginBridges.setBackground(plugin.id, component ? 'background' : 'needs-update');
        setBridge(() => component);
      },
      (e: unknown) => {
        console.error(`[mcp] ${plugin.id} could not start`, e);
        if (!gone) pluginBridges.setBackground(plugin.id, 'failed');
      },
    );
    return () => {
      gone = true;
      pluginBridges.setBackground(plugin.id, null);
    };
  }, [plugin]);
  if (!Bridge) return null;
  return <Quiet pluginId={plugin.id}><Bridge /></Quiet>;
}

/** A plugin that throws here must not take the app's screen with it. */
class Quiet extends Component<{ pluginId: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(e: unknown) {
    console.error(`[mcp] ${this.props.pluginId} stopped`, e);
    pluginBridges.setBackground(this.props.pluginId, 'failed');
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
