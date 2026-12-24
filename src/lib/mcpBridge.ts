// The `mcp:call` listener behind every built-in MCP bridge.
//
// The Rust side (src-tauri/src/mcp_bridge.rs) checks a call against what the
// user allows, then sends it to the webview as an `mcp:call` event. Every
// bridge hears every call and answers the tools it owns with `mcp_respond`.

export interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** MCP's hints. `readOnlyHint` also decides what a client may still do when
   *  the user made the tool read-only, so it must be true to the letter. */
  annotations?: { title?: string; readOnlyHint?: boolean; destructiveHint?: boolean };
}

/**
 * Adds the hints to a catalogue. `reads` change nothing at all; `adds` change
 * something but overwrite and delete nothing. Everything else counts as
 * destructive, which makes clients ask before they call it.
 */
export function withHints(tools: McpToolDef[], { reads, adds }: { reads: string[]; adds: string[] }): McpToolDef[] {
  return tools.map((tool) => {
    const readOnlyHint = reads.includes(tool.name);
    return { ...tool, annotations: { readOnlyHint, destructiveHint: !readOnlyHint && !adds.includes(tool.name) } };
  });
}

export type McpToolHandler = (args: Record<string, unknown>) => Promise<unknown>;

interface McpCallEvent {
  id: string;
  tool: string;
  args: Record<string, unknown> | null;
}

/** How a bridge reaches the app: directly, or through a tool's SDK so that
 *  its calls are checked against the manifest and audited (`sdk.native`). */
export interface McpBridgeIo {
  invoke(command: string, args: Record<string, unknown>): Promise<unknown>;
  listen(event: string, onPayload: (payload: McpCallEvent) => void): Promise<() => void>;
}

const tauriIo: McpBridgeIo = {
  invoke: async (command, args) => (await import('@tauri-apps/api/core')).invoke(command, args),
  listen: async (event, onPayload) =>
    (await import('@tauri-apps/api/event')).listen<McpCallEvent>(event, (e) => onPayload(e.payload)),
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
   * right after it sees it.
   */
  serial?: boolean;
}

/**
 * Listens first and registers after, so a tool is never listed before
 * something answers it. Returns the cleanup.
 */
export function startMcpBridge({ tools, handlers, io = tauriIo, serial = false }: McpBridgeOptions): () => void {
  let stopped = false;
  let registered = false;
  let unlisten: (() => void) | null = null;
  let queue: Promise<void> = Promise.resolve();
  const reads = new Set(Object.values(tools).flat().filter((t) => t.annotations?.readOnlyHint).map((t) => t.name));

  const answer = async ({ id, tool, args }: McpCallEvent, changesState: boolean) => {
    let result: unknown = null;
    let error: string | null = null;
    try {
      result = (await handlers()[tool](args ?? {})) ?? null;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    if (changesState) await rendered();
    await io.invoke('mcp_respond', { id, result, error }).catch((e: unknown) => console.error(`[mcp] could not answer ${tool}`, e));
  };

  void (async () => {
    const stop = await io.listen('mcp:call', (call) => {
      if (!Object.hasOwn(handlers(), call.tool)) return; // another bridge's tool
      if (serial && !reads.has(call.tool)) queue = queue.then(() => answer(call, true));
      else void answer(call, false);
    });
    if (stopped) {
      stop();
      return;
    }
    unlisten = stop;
    registered = true;
    for (const [pluginId, defs] of Object.entries(tools)) await io.invoke('mcp_register_tools', { pluginId, tools: defs });
  })().catch((e: unknown) => console.error('[mcp] could not start a bridge', e));

  return () => {
    stopped = true;
    unlisten?.();
    if (!registered) return;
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
