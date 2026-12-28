import { useEffect, useRef, useState } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { startMcpBridge, withHints, type McpBridgeIo, type McpToolDef, type McpToolHandler } from './mcpBridge';

const def = (name: string): McpToolDef => ({ name, description: name, inputSchema: { type: 'object' } });
const settle = () => new Promise((r) => setTimeout(r, 5));

function fakeIo() {
  const log: string[] = [];
  const answers: Record<string, unknown>[] = [];
  const progress: Record<string, unknown>[] = [];
  const heard = new Map<string, (payload: never) => void>();
  const io: McpBridgeIo = {
    listen: async (event, onPayload) => {
      log.push(`listen ${event}`);
      heard.set(event, onPayload);
      return () => log.push(`unlisten ${event}`);
    },
    invoke: async (command, args) => {
      if (command === 'mcp_respond') answers.push(args);
      else if (command === 'mcp_progress') progress.push(args);
      else log.push(`${command} ${String(args.pluginId)}`);
    },
  };
  return {
    io, log, answers, progress,
    emit: (tool: string, args?: Record<string, unknown>) => heard.get('mcp:call')?.({ id: tool, tool, args: args ?? null } as never),
    cancel: (id: string) => heard.get('mcp:cancel')?.({ id } as never),
  };
}

describe('startMcpBridge', () => {
  it('listens before it registers, so no listed tool is without an answer', async () => {
    const { io, log } = fakeIo();
    const stop = startMcpBridge({ tools: { a: [def('a_1')], b: [def('b_1')] }, handlers: () => ({}), io });
    await settle();
    expect(log).toEqual(['listen mcp:cancel', 'listen mcp:call', 'mcp_register_tools a', 'mcp_register_tools b']);
    stop();
    expect(log.slice(4)).toEqual(['unlisten mcp:cancel', 'unlisten mcp:call', 'mcp_unregister_tools a', 'mcp_unregister_tools b']);
  });

  it('stopped before it was listening: neither registers nor unregisters', async () => {
    const { io, log } = fakeIo();
    startMcpBridge({ tools: { a: [def('a_1')] }, handlers: () => ({}), io })();
    await settle();
    expect(log).toEqual(['listen mcp:cancel', 'listen mcp:call', 'unlisten mcp:cancel', 'unlisten mcp:call']);
  });

  it('answers results, empty results and errors, and leaves other tools alone', async () => {
    const { io, answers, emit } = fakeIo();
    const handlers = {
      echo: async (args: Record<string, unknown>) => args,
      nothing: async () => undefined,
      fail: async () => { throw new Error('no'); },
    };
    startMcpBridge({ tools: {}, handlers: () => handlers, io });
    await settle();
    emit('echo', { x: 1 });
    emit('nothing');
    emit('fail');
    emit('someone_elses');
    emit('toString');
    await settle();
    expect(answers).toEqual([
      { id: 'echo', result: { x: 1 }, error: null },
      { id: 'nothing', result: null, error: null },
      { id: 'fail', result: null, error: 'no' },
    ]);
  });

  it('serial: changes wait for each other, reads do not wait', async () => {
    const { io, answers, emit } = fakeIo();
    let release = () => {};
    const running = vi.fn();
    const handlers = {
      slow: () => new Promise<void>((r) => { release = r; }),
      next: async () => running(),
      look: async () => 'seen',
    };
    const tools = withHints([def('slow'), def('next'), def('look')], { reads: ['look'], adds: [] });
    startMcpBridge({ tools: { t: tools }, handlers: () => handlers, io, serial: true });
    await settle();
    emit('slow');
    emit('next');
    emit('look');
    await settle();
    expect(running).not.toHaveBeenCalled();
    expect(answers.map((a) => a.id)).toEqual(['look']);
    release();
    await settle();
    expect(answers.map((a) => a.id)).toEqual(['look', 'slow', 'next']);
  });

  it('serial: long calls wait for each other, and hold up nothing else', async () => {
    const { io, answers, emit } = fakeIo();
    const release: (() => void)[] = [];
    const wait = () => new Promise<void>((r) => { release.push(r); });
    const handlers = { run: wait, run_again: wait, change: async () => 'changed' };
    const tools = withHints([def('run'), def('run_again'), def('change')], { reads: [], adds: [] });
    startMcpBridge({ tools: { t: tools }, handlers: () => handlers, io, serial: { long: ['run', 'run_again'] } });
    await settle();
    emit('run');
    emit('run_again');
    emit('change');
    await settle();
    expect(answers.map((a) => a.id)).toEqual(['change']);
    expect(release).toHaveLength(1);
    release[0]();
    await settle();
    expect(release).toHaveLength(2);
  });

  it('tells a handler that the client gave up, and skips what had not begun', async () => {
    const { io, answers, emit, cancel } = fakeIo();
    const next = vi.fn();
    const handlers: Record<string, McpToolHandler> = {
      slow: (_args, { signal }) => new Promise((_r, reject) => signal.addEventListener('abort', () => reject(new Error('stopped')))),
      next,
    };
    startMcpBridge({ tools: { t: withHints([def('slow'), def('next')], { reads: [], adds: [] }) }, handlers: () => handlers, io, serial: true });
    await settle();
    emit('slow');
    emit('next');
    await settle();
    cancel('next');
    cancel('nobody');
    cancel('slow');
    await settle();
    expect(answers.map((a) => a.id)).toEqual(['slow', 'next']);
    expect(answers[0].error).toBe('stopped');
    expect(next).not.toHaveBeenCalled();
  });

  it('passes progress on, and works on where the app does not know the command', async () => {
    const { io, answers, progress, emit } = fakeIo();
    const invoke = io.invoke;
    let known = true;
    io.invoke = async (command, args) => {
      if (command === 'mcp_progress' && !known) throw new Error('unknown command');
      return invoke(command, args);
    };
    const run: McpToolHandler = async (_args, { progress: report }) => { report(1, 2, 'half'); report(2); return 'done'; };
    startMcpBridge({ tools: {}, handlers: () => ({ run }), io });
    await settle();
    emit('run');
    await settle();
    known = false;
    emit('run');
    await settle();
    expect(progress).toEqual([
      { id: 'run', progress: 1, total: 2, message: 'half' },
      { id: 'run', progress: 2, total: null, message: null },
    ]);
    expect(answers.map((a) => a.result)).toEqual(['done', 'done']);
  });

  it('serial: a read right after an answered change sees the change', async () => {
    const { io, emit } = fakeIo();
    const seen: unknown[] = [];
    renderHook(() => {
      const [value, setValue] = useState('before');
      const handlers = useRef<Record<string, McpToolHandler>>({});
      handlers.current = { change: async () => setValue('after'), look: async () => value };
      useEffect(() => {
        const invoke = io.invoke;
        const stop = startMcpBridge({
          tools: { t: withHints([def('change'), def('look')], { reads: ['look'], adds: [] }) },
          handlers: () => handlers.current,
          serial: true,
          io: {
            ...io,
            // As a client: the next call goes out when the answer is there.
            invoke: async (command, args) => {
              if (args.id === 'change') emit('look');
              if (args.id === 'look') seen.push(args.result);
              return invoke(command, args);
            },
          },
        });
        return stop;
      }, []);
    });
    await settle();
    emit('change');
    await waitFor(() => expect(seen).toEqual(['after']));
  });
});

describe('withHints', () => {
  it('what is not named as a read or an addition is destructive', () => {
    const hints = withHints([def('r'), def('a'), def('d')], { reads: ['r'], adds: ['a'], repeatable: ['d'], outside: ['r'] }).map((t) => t.annotations);
    expect(hints).toEqual([
      { readOnlyHint: true },
      { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    ]);
  });
});
