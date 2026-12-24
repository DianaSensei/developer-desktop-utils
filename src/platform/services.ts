import { useEffect } from 'react';
import { useAppConfig } from '@/contexts/AppConfigContext';
import { liveConnections } from '@/lib/liveConnections';
import { isMcpPlugin, pluginBridges } from './mcp';
import { getPlugin } from './registry';
import type { AppConfig } from '@/config/appConfig';
import type { PluginSdk } from './sdk';

/**
 * Platform services that are React hooks. They cannot live on the `sdk`
 * object, but are exported from '@/platform' like the rest of the platform.
 */

/**
 * App tuning values (editor debounce, generator limits...). Read-only:
 * users change them in Settings.
 */
export function usePluginConfig(): AppConfig {
  return useAppConfig().config;
}

/**
 * Marks the plugin as having a live connection (sidebar dot). The id comes
 * from the SDK, so it cannot drift from the manifest.
 *
 * Not cleared on unmount: connections live in Rust and persist when the
 * user switches tools.
 */
export function useLiveConnection(sdk: PluginSdk, connected: boolean): void {
  useEffect(() => {
    liveConnections.set(sdk.id, connected);
  }, [sdk.id, connected]);
}

/**
 * For the screen of an installed plugin that has MCP tools: whether it should
 * run its own MCP bridge while it is mounted. The plugin's background bridge
 * (the bundle's `McpBridge` export) steps aside for as long, so that one
 * instance answers, with the same state the user sees.
 *
 * What clients may do is not decided here: the app checks the user's
 * Settings → MCP choices before a call reaches any bridge.
 */
export function usePluginMcpBridgeActive(sdk: PluginSdk): boolean {
  const plugin = getPlugin(sdk.id);
  const active = !!plugin && isMcpPlugin(plugin);
  useEffect(() => (active ? pluginBridges.screenMounted(sdk.id) : undefined), [active, sdk.id]);
  return active;
}
