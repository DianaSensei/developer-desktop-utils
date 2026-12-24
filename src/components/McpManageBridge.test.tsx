import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';

/** `isTauri` is read when a module loads, so everything is imported after
 *  `__TAURI_INTERNALS__` is set. */

const invoke = vi.fn(async (command: unknown, _args?: unknown) =>
  (command === 'mock_status' ? { running: false, host: '127.0.0.1', port: 0 } : undefined) as unknown);
let emit: ((payload: { id: string; tool: string; args: unknown }) => void) | undefined;
vi.mock('@tauri-apps/api/core', () => ({ invoke: (command: unknown, args?: unknown) => invoke(command, args) }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (event: string, cb: (e: { payload: unknown }) => void) => {
    if (event !== 'mcp:call') return () => {};
    emit = (payload) => cb({ payload });
    return () => { emit = undefined; };
  },
}));

beforeEach(() => {
  vi.resetModules();
  invoke.mockClear();
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
});
afterEach(() => {
  cleanup();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  localStorage.clear();
});

async function mount() {
  const { FeatureProvider } = await import('@/contexts/FeatureContext');
  const { MockServerRuntimeProvider } = await import('@/components/tools/mockserver/mcpRuntimeContext');
  const { McpManageBridge } = await import('./McpManageBridge');
  const { useMcpAccess, useMcpEnabled } = await import('@/hooks/useMcpAccess');
  const settings = {} as { access: ReturnType<typeof useMcpAccess>; mcp: ReturnType<typeof useMcpEnabled> };
  const Probe = () => {
    settings.access = useMcpAccess();
    settings.mcp = useMcpEnabled();
    return null;
  };
  render(<FeatureProvider><MockServerRuntimeProvider><McpManageBridge /><Probe /></MockServerRuntimeProvider></FeatureProvider>);
  await waitFor(() => expect(emit).toBeDefined());
  return settings;
}

const policies = () => invoke.mock.calls.filter(([c]) => c === 'mcp_set_policy').map(([, a]) => (a as { policy: unknown }).policy);

async function call(tool: string, args: unknown = {}) {
  invoke.mockClear();
  await act(async () => { emit!({ id: '1', tool, args }); });
  await waitFor(() => expect(invoke.mock.calls.some(([c]) => c === 'mcp_respond')).toBe(true));
  return invoke.mock.calls.find(([c]) => c === 'mcp_respond')![1] as { result: any; error: string | null }; // eslint-disable-line @typescript-eslint/no-explicit-any
}

describe('McpManageBridge', () => {
  it('passes the choices on at the start and after every change', async () => {
    const settings = await mount();
    await waitFor(() => expect(policies()).toEqual([{ enabled: true, access: {} }]));
    act(() => settings.access.setAccess('mock-server', 'read'));
    await waitFor(() => expect(policies().at(-1)).toEqual({ enabled: true, access: { 'mock-server': 'read' } }));
    act(() => settings.mcp.setEnabled(false));
    await waitFor(() => expect(policies().at(-1)).toEqual({ enabled: false, access: { 'mock-server': 'read' } }));
  });

  it('a client can lower the access of a tool but never raise it', async () => {
    const settings = await mount();
    expect((await call('devtool_mcp_limit_tool', { tool: 'api-client', access: 'read' })).result).toMatchObject({ ok: true });
    expect(settings.access.accessOf('api-client')).toBe('read');
    act(() => settings.access.setAccess('api-client', 'off'));
    const refused = await call('devtool_mcp_limit_tool', { tool: 'api-client', access: 'read' });
    expect(refused.error).toContain('Only the user can raise its access');
    expect(settings.access.accessOf('api-client')).toBe('off');
    expect((await call('devtool_mcp_limit_tool', { tool: 'api-client', access: 'full' })).error).toContain('"read" or "off"');
    expect((await call('devtool_mcp_limit_tool', { tool: 'nope', access: 'off' })).error).toContain('"tool" must be one of');
  });

  it('status says what is on and who can change it', async () => {
    const settings = await mount();
    act(() => settings.access.setAccess('json', 'off'));
    const { result } = await call('devtool_mcp_status');
    expect(result.enabled).toBe(true);
    expect(result.tools).toContainEqual({ id: 'json', label: 'JSON Formatter', access: 'off', answers: false });
    expect(result.tools).toContainEqual({ id: 'api-client', label: 'API Client', access: 'full', answers: true });
    act(() => settings.mcp.setEnabled(false));
    const off = await call('devtool_mcp_status');
    expect(off.result).toMatchObject({ enabled: false, note: expect.stringContaining('Only they can turn it on') });
  });
});
