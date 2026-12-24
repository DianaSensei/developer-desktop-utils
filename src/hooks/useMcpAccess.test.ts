import { afterEach, describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { storageGet, storageRemove, storageSet } from '@/lib/persistentStore';
import { limitedAccess, useMcpAccess, useMcpEnabled } from './useMcpAccess';

/** Read by Settings, the dialog, the plugin host and the bridge that passes
 *  them on to Rust; a change from any one must reach the others at once. */

const ACCESS = 'devtool-mcp-tool-enabled';

afterEach(() => {
  storageRemove('devtool-mcp-enabled');
  storageRemove(ACCESS);
});

describe('MCP settings', () => {
  it('start open: MCP on and every tool with full access', () => {
    expect(renderHook(() => useMcpEnabled()).result.current.enabled).toBe(true);
    expect(renderHook(() => useMcpAccess()).result.current.accessOf('redis-client')).toBe('full');
  });

  it('a change in one reader reaches the others', () => {
    const a = renderHook(() => useMcpEnabled());
    const b = renderHook(() => useMcpEnabled());
    act(() => a.result.current.setEnabled(false));
    expect(b.result.current.enabled).toBe(false);
  });

  it('changes from two places merge instead of overwriting', () => {
    const mcp = renderHook(() => useMcpAccess());
    const settings = renderHook(() => useMcpAccess());
    act(() => mcp.result.current.setAccess('base64', 'off'));
    act(() => settings.result.current.setAccess('mock-server', 'read'));
    expect(mcp.result.current.accessOf('mock-server')).toBe('read');
    expect(settings.result.current.accessOf('base64')).toBe('off');
    expect(limitedAccess(mcp.result.current.map)).toEqual({ base64: 'off', 'mock-server': 'read' });
  });

  it('keeps what was switched off in an earlier version, and stores it so that version still understands', () => {
    storageSet(ACCESS, JSON.stringify({ 'redis-client': false, json: true }));
    const { result } = renderHook(() => useMcpAccess());
    expect(result.current.accessOf('redis-client')).toBe('off');
    expect(result.current.accessOf('json')).toBe('full');
    act(() => result.current.setAccess('json', 'off'));
    act(() => result.current.setAccess('redis-client', 'full'));
    expect(JSON.parse(storageGet(ACCESS)!)).toEqual({ 'redis-client': true, json: false });
  });
});
