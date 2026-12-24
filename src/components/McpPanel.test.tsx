import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AppConfigProvider } from '@/contexts/AppConfigContext';
import { FeatureProvider } from '@/contexts/FeatureContext';
import { storageGet, storageRemove } from '@/lib/persistentStore';
import { McpPanel } from './McpPanel';

const PATH = '/Applications/DevTool.app/Contents/MacOS/devtool-mcp-server';
let states: Record<string, string>;
let fail: string | null;
const calls = Array.from({ length: 8 }, (_, i) => ({ at: i, client: 'claude-code', tool: `tool_${i}`, outcome: i === 0 ? 'refused' : 'ok', ms: 3 }));
const commands: unknown[][] = [];

vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: async (command: string, args?: { id: string }) => {
    commands.push([command, args]);
    if (command === 'mcp_sidecar_path') return PATH;
    if (command === 'mcp_activity') return calls;
    if (command === 'mcp_clients') return Object.entries(states).map(([id, state]) => ({ id, name: id, file: `~/${id}.json`, state }));
    if (fail) throw fail;
    states[args!.id] = command === 'mcp_client_connect' ? 'connected' : 'none';
    return undefined;
  },
}));

beforeEach(() => {
  states = { cursor: 'none', codex: 'outdated', vscode: 'unreadable', windsurf: 'missing' };
  fail = null;
  commands.length = 0;
});
afterEach(() => {
  cleanup();
  storageRemove('devtool-mcp-enabled');
  storageRemove('devtool-mcp-tool-enabled');
});

const show = async () => {
  render(<AppConfigProvider><FeatureProvider><McpPanel /></FeatureProvider></AppConfigProvider>);
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};

describe('McpPanel', () => {
  it('connects an app with one press, and says what to do next', async () => {
    await show();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Connect cursor' })); });
    expect(commands).toContainEqual(['mcp_client_connect', { id: 'cursor' }]);
    expect(await screen.findByText(/cursor is connected\. Start a new session/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove cursor' })).toBeTruthy();
  });

  it('tells apart an old entry, a file it cannot read and an app that is not here', async () => {
    await show();
    expect(screen.getByText('Reconnect')).toBeTruthy();
    expect(screen.getByText(/Could not read ~\/vscode\.json/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Connect vscode' })).toBeNull();
    expect(screen.getByText('Not found on this computer: windsurf.')).toBeTruthy();
  });

  it('shows why an app could not be connected', async () => {
    fail = 'mcp.json was left as it is';
    await show();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Connect cursor' })); });
    expect(await screen.findByText('mcp.json was left as it is')).toBeTruthy();
  });

  it('the command by hand works in every folder, and is out of the way while the buttons will do', async () => {
    const command = `claude mcp add devtool --scope user -- "${PATH}"`;
    await show();
    expect(screen.getByText(command)).toBeTruthy(); // one app's file cannot be read
    cleanup();
    states = { cursor: 'none' };
    await show();
    expect(screen.queryByText(command)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'How to add it' }));
    expect(screen.getByText(command)).toBeTruthy();
  });

  it('sets the level of a tool, and hides the levels while MCP is off', async () => {
    await show();
    const levels = screen.getByLabelText('MCP access to API Client');
    fireEvent.click(within(levels).getByText('Read only'));
    expect(JSON.parse(storageGet('devtool-mcp-tool-enabled')!)).toEqual({ 'api-client': 'read' });
    fireEvent.click(screen.getByRole('switch', { name: 'Let AI clients use DevTool' }));
    expect(screen.queryByLabelText('MCP access to API Client')).toBeNull();
  });

  it('lists the latest calls, the rest on request', async () => {
    await show();
    expect(screen.getByText('Refused')).toBeTruthy();
    expect(screen.queryByText('tool_7')).toBeNull();
    fireEvent.click(screen.getByText('Show all 8'));
    expect(screen.getByText('tool_7')).toBeTruthy();
  });
});
