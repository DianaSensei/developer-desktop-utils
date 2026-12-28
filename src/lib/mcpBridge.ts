// The `mcp:call` listener behind every built-in MCP bridge.
//
// The Rust side (src-tauri/src/mcp_bridge.rs) checks a call against what the
// user allows, then sends it to the webview as an `mcp:call` event. Every
// bridge hears every call and answers the tools it owns with `mcp_respond`.

export interface McpToolDef {
  name: string;
  description: string;
  /** Checked in Rust (mcp_args.rs) before a handler sees the arguments, so it
   *  has to name every argument the handler reads. */
  inputSchema: Record<string, unknown>;
  /** Only for results that always look like this: clients hold DevTool to it. */
  outputSchema?: Record<string, unknown>;
  /** MCP's hints. `readOnlyHint` also decides what a client may still do when
   *  the user made the tool read-only, so it must be true to the letter. */
  annotations?: {
    title?: string; readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean;
  };
}

interface Hints {
  /** Change nothing at all. */
  reads: string[];
  /** Change something, but overwrite and delete nothing. */
  adds: string[];
  /** Changes that a second call with the same arguments does not repeat. */
  repeatable?: string[];
  /** Reach other systems, or bring back what others wrote. */
  outside?: string[] | 'all';
}

/** Adds the hints to a catalogue. What is in neither `reads` nor `adds` counts
 *  as destructive, which makes clients ask before they call it. */
export function withHints(tools: McpToolDef[], { reads, adds, repeatable = [], outside = [] }: Hints): McpToolDef[] {
  return tools.map((tool) => {
    const readOnlyHint = reads.includes(tool.name);
    const reachesOut = outside === 'all' || outside.includes(tool.name);
    // Only what differs from the hint's default in MCP: the list goes to every
    // client in every session.
    return {
      ...tool,
      annotations: {
        readOnlyHint,
        ...(readOnlyHint ? {} : { destructiveHint: !adds.includes(tool.name) }),
        ...(!readOnlyHint && repeatable.includes(tool.name) ? { idempotentHint: true } : {}),
        ...(reachesOut ? {} : { openWorldHint: false }),
      },
    };
  });
}

/** For an object whose fields the tool's schema does not list in full, to keep
 *  the catalogue short: refuses those that `shape` does not have. They would
 *  be stored and never used. */
export function refuseUnknown(given: unknown, shape: object, at: string, optional: string[] = []) {
  if (!given || typeof given !== 'object') return;
  for (const [name, value] of Object.entries(given)) {
    const path = `${at}.${name}`;
    if (optional.includes(path)) continue;
    if (!Object.hasOwn(shape, name)) throw new Error(`Nothing was changed. "${path}" is not a field. The fields of "${at}" are: ${Object.keys(shape).join(', ')}.`);
    const inner = (shape as Record<string, unknown>)[name];
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) refuseUnknown(value, inner, path, optional);
  }
}
/** What a handler can know and say about the call it works on. */
export interface McpCall {
  /** Aborted when the client gave up on the call. */
  signal: AbortSignal;
  /** How far a long call has come. Each one also gives it more time. */
  progress(done: number, total?: number, message?: string): void;
}

export type McpToolHandler = (args: Record<string, unknown>, call: McpCall) => Promise<unknown>;

interface McpCallEvent {
  id: string;
  tool: string;
  args: Record<string, unknown> | null;
}

/** How a bridge reaches the app: directly, or through a tool's SDK so that
 *  its calls are checked against the manifest and audited (`sdk.native`). */
export interface McpBridgeIo {
  invoke(command: string, args: Record<string, unknown>): Promise<unknown>;
  listen<T>(event: string, onPayload: (payload: T) => void): Promise<() => void>;
}

const tauriIo: McpBridgeIo = {
  invoke: async (command, args) => (await import('@tauri-apps/api/core')).invoke(command, args),
  listen: async <T>(event: string, onPayload: (payload: T) => void) =>
    (await import('@tauri-apps/api/event')).listen<T>(event, (e) => onPayload(e.payload)),
};

export interface McpBridgeOptions {
  /** Tools by the id the user's access level is set for (Settings → MCP). */
  tools: Record<string, McpToolDef[]>;
  /** Read on every call, so it can close over the latest state. */
  handlers: () => Record<string, McpToolHandler>;
  io?: McpBridgeIo;
  /**
   * For handlers that work on React state. One change at a time: MCP clients
   * call tools in parallel, and two that read the same render would write over
   * each other. And a change is answered once it is rendered, so that a read
   * right after it sees it. `long` names tools that can take a while and look
   * after the state themselves: they wait for each other only.
   */
  serial?: boolean | { long: string[] };
}

/**
 * Listens first and registers after, so a tool is never listed before
 * something answers it. Returns the cleanup.
 */
export function startMcpBridge({ tools, handlers, io = tauriIo, serial = false }: McpBridgeOptions): () => void {
  let stopped = false;
  let registered = false;
  const cleanups: (() => void)[] = [];
  const reads = new Set(Object.values(tools).flat().filter((t) => t.annotations?.readOnlyHint).map((t) => t.name));
  const long = new Set(typeof serial === 'object' ? serial.long : []);
  const queues = { short: Promise.resolve(), long: Promise.resolve() };
  const running = new Map<string, AbortController>();

  const answer = async ({ id, tool, args }: McpCallEvent, abort: AbortController, changesState: boolean) => {
    let result: unknown = null;
    let error: string | null = null;
    try {
      // Given up on while it waited for its turn: nothing has to happen.
      abort.signal.throwIfAborted();
      result = (await handlers()[tool](args ?? {}, {
        signal: abort.signal,
        progress: (progress, total, message) =>
          void io.invoke('mcp_progress', { id, progress, total: total ?? null, message: message ?? null }).catch(() => {}),
      })) ?? null;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    running.delete(id);
    if (changesState) await rendered();
    await io.invoke('mcp_respond', { id, result, error }).catch((e: unknown) => console.error(`[mcp] could not answer ${tool}`, e));
  };

  void (async () => {
    cleanups.push(
      await io.listen<{ id: string }>('mcp:cancel', ({ id }) => running.get(id)?.abort()),
      await io.listen<McpCallEvent>('mcp:call', (call) => {
        if (!Object.hasOwn(handlers(), call.tool)) return; // another bridge's tool
        const abort = new AbortController();
        running.set(call.id, abort);
        if (!serial || reads.has(call.tool)) {
          void answer(call, abort, false);
          return;
        }
        const queue = long.has(call.tool) ? 'long' : 'short';
        queues[queue] = queues[queue].then(() => answer(call, abort, true));
      }),
    );
    if (stopped) {
      cleanups.forEach((stop) => stop());
      return;
    }
    registered = true;
    for (const [pluginId, defs] of Object.entries(tools)) await io.invoke('mcp_register_tools', { pluginId, tools: defs });
  })().catch((e: unknown) => console.error('[mcp] could not start a bridge', e));

  return () => {
    stopped = true;
    if (!registered) return;
    cleanups.forEach((stop) => stop());
    for (const pluginId of Object.keys(tools)) io.invoke('mcp_unregister_tools', { pluginId }).catch(() => {});
  };
}

/** Lets React render a call's update: it does so in a task of its own, queued
 *  by the update, so that one is over two turns later. */
async function rendered(): Promise<void> {
  await nextTurn();
  await nextTurn();
}

/** Not `setTimeout`: timers slow down to one a second while the window is
 *  hidden. */
function nextTurn(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
}
