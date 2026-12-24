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
   * One call at a time (reads aside), with a turn of the event loop in between. For handlers
   * that merge onto React state: MCP clients call tools in parallel, and two
   * calls reading the same render would write over each other.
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

  const answer = async ({ id, tool, args }: McpCallEvent) => {
    try {
      const result = (await handlers()[tool](args ?? {})) ?? null;
      await io.invoke('mcp_respond', { id, result, error: null });
    } catch (e) {
      await io.invoke('mcp_respond', { id, result: null, error: e instanceof Error ? e.message : String(e) });
    }
  };

  void (async () => {
    const stop = await io.listen('mcp:call', (call) => {
      if (!Object.hasOwn(handlers(), call.tool)) return; // another bridge's tool
      if (serial && !reads.has(call.tool)) queue = queue.then(() => answer(call)).then(nextTurn);
      else void answer(call);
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

/** Lets React render the last call's update. Not `setTimeout`: timers slow
 *  down to one a second while the window is hidden. */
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
