import { useEffect, useRef, useState } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { startMcpBridge, withHints, type McpBridgeIo, type McpToolDef, type McpToolHandler } from './mcpBridge';

const def = (name: string): McpToolDef => ({ name, description: name, inputSchema: { type: 'object' } });
const settle = () => new Promise((r) => setTimeout(r, 5));

function fakeIo() {
  const log: string[] = [];
  const answers: Record<string, unknown>[] = [];
  let emit: (tool: string, args?: Record<string, unknown>) => void = () => {};
  const io: McpBridgeIo = {
    listen: async (_event, onPayload) => {
      log.push('listen');
      emit = (tool, args) => onPayload({ id: tool, tool, args: args ?? null });
      return () => log.push('unlisten');
    },
    invoke: async (command, args) => {
      if (command === 'mcp_respond') answers.push(args);
      else log.push(`${command} ${String(args.pluginId)}`);
    },
  };
  return { io, log, answers, emit: (tool: string, args?: Record<string, unknown>) => emit(tool, args) };
}

describe('startMcpBridge', () => {
  it('listens before it registers, so no listed tool is without an answer', async () => {
    const { io, log } = fakeIo();
    const stop = startMcpBridge({ tools: { a: [def('a_1')], b: [def('b_1')] }, handlers: () => ({}), io });
    await settle();
    expect(log).toEqual(['listen', 'mcp_register_tools a', 'mcp_register_tools b']);
    stop();
    expect(log.slice(3)).toEqual(['unlisten', 'mcp_unregister_tools a', 'mcp_unregister_tools b']);
  });

  it('stopped before it was listening: neither registers nor unregisters', async () => {
    const { io, log } = fakeIo();
    startMcpBridge({ tools: { a: [def('a_1')] }, handlers: () => ({}), io })();
    await settle();
    expect(log).toEqual(['listen', 'unlisten']);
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
    const hints = withHints([def('r'), def('a'), def('d')], { reads: ['r'], adds: ['a'] }).map((t) => t.annotations);
    expect(hints).toEqual([
      { readOnlyHint: true, destructiveHint: false },
      { readOnlyHint: false, destructiveHint: false },
      { readOnlyHint: false, destructiveHint: true },
    ]);
  });
});
