# MCP for DevTool

Lets an AI client (Claude Code, Claude Desktop, Cursor, VS Code, Codex, …) work
with DevTool's tools: send API requests and run collections, drive the mock
server, look into Redis, Kafka, RabbitMQ and containers through the plugins,
and use the encoding, JSON, JWT, data, time, cron, DNS and port tools.

**Opening DevTool is all it takes.** Every tool answers while the app is open,
whatever is on its screen, and on a Mac also while its window is closed. When
the app is not running, a call answers that it has to be opened.

## Connect a client

**Settings → MCP** (also behind **MCP** in the Mock Server and in the API
Client's **More** menu) lists the AI apps found on this computer. Press
**Connect**, then start a new session in that app.

Connect adds one entry to the app's own config file and leaves the rest as it
is. The version before the change is kept beside it as
`<file>.devtool-backup`. A file that is not plain JSON or TOML, such as a VS
Code `mcp.json` with comments, is never changed; add the entry by hand.

| App | File |
|---|---|
| Claude Code | `~/.claude.json` |
| Claude Desktop | `claude_desktop_config.json` in its config folder |
| Cursor | `~/.cursor/mcp.json` |
| VS Code | `mcp.json` in the user folder |
| Codex | `~/.codex/config.toml` |
| Gemini CLI | `~/.gemini/settings.json` |
| Windsurf | `~/.codeium/windsurf/mcp_config.json` |

For any other app, **Other apps → How to add it** has the command and the JSON
to copy. An
entry from an earlier version, under any name, keeps working and shows as
connected.

A Claude Code account in its own directory (`CLAUDE_CONFIG_DIR`) has its own
config: run the command from **Other apps** with that variable set.

## What a client may do

All of this is in **Settings → MCP**:

- **The switch at the top** turns MCP off altogether. It is on by default.
- **Each tool has a level:** off, read only, or full. Read only lets a client
  look but not change, delete or send anything. A tool starts at full.
- **Recent calls** lists the last 100 calls since the app was opened: when,
  which client, which tool, and how it ended, or that the client cancelled it. Arguments and results are not
  kept.

The levels are enforced in the app before a call reaches a tool
(`src-tauri/src/mcp_policy.rs`). A client can see its access and lower it
(`devtool_mcp_limit_tool`), never raise it.

Every tool also tells the client whether it only reads, can overwrite and
delete, can be repeated without harm, and reaches other systems (MCP's
`readOnlyHint`, `destructiveHint`, `idempotentHint` and `openWorldHint`).
Clients use that to decide when to ask you first.

**A call that is not right does not run.** Arguments are checked in the app
before a tool gets them: an unknown or misspelt name, a wrong type or a missing
value is refused with what to change. So a call with `conectionId` does not end
up on the connection you have open. DevTool takes 600 calls a minute and 64 at
once, so a client in a loop cannot flood it, and refuses calls from web pages.

**Credentials stay in the app.** The API Client's Vault is not reachable over
MCP. A secret variable, and a password, token or key typed into a request,
comes back as `••••••••`; a client that sends the dots back keeps what is
stored, and can take the secret mark off a variable only with a new value. Values that a server echoes in a response are scrubbed like in History.
Redis and RabbitMQ connections say whether there is a password, not which.

## How it works

`devtool-mcp-server` (`src-tauri/src/bin/devtool-mcp-server.rs`) is a small
MCP server over stdio that ships inside the app. The client starts it; it
forwards each call over HTTP to a server the app runs on 127.0.0.1
(`src-tauri/src/mcp_bridge.rs`), which hands it to the window as an `mcp:call`
event. The bridge that owns the tool answers with `mcp_respond`:

- `McpToolBridges.tsx`: API Client and Mock Server, on the same store the
  screens use.
- `McpUtilityBridge.tsx`: the tools that keep no state.
- `McpPluginHost.tsx`: installed plugins. A plugin's bundle exports
  `McpBridge`, a component without UI that answers while the plugin's screen is
  closed; while it is open the screen answers itself. A plugin released before
  this answers only while it is open, and Settings says so.
- `McpManageBridge.tsx`: the `devtool_mcp_*` tools, and passing the settings on
  to Rust.

The server speaks MCP 2026-07-28 (`server/discover`, `subscriptions/listen`) and
the versions before it that open a session with `initialize`. When a client
cancels a call, the app stops working on it. A long call, such as
`run_collection`, reports how far it is, and each report gives it two more
minutes, up to half an hour; without any report a call ends after two minutes.

The two processes find each other through `<app data>/mcp-bridge.json` (port and
a random token, readable by you only), which the server reads on every call, so
restarting DevTool needs nothing on the client's side. The server checks the
tool list every few seconds and tells the client when it changed. While the app
is closed it lists the tools it saw last, so a session that starts first has
them too.

On macOS the server runs from a copy in
`~/Library/Application Support/com.desktop-devtool-app/mcp/`: macOS counts any
process running from `DevTool.app` as DevTool itself, and clicking the app
would do nothing while a client is connected. A Linux AppImage gives clients
such a copy as well, since its own files get a new path on every launch.

## Developing DevTool from source

The repo root ships a checked-in `.mcp.json` that runs the same binary via
`cargo run --release --bin devtool-mcp-server`, so Claude Code picks it up
with zero manual setup: open Claude Code anywhere inside this repo, approve
the project's MCP server prompt once, and it's available in every future
session opened here (requires the same Rust toolchain building the app
already needs — nothing extra to install).

The binary lives in the app's crate, so the **first** start compiles all of
Tauri in release mode — several minutes on a fresh checkout, and on Linux it
needs the same WebKitGTK/GTK dev packages as the app. That is longer than an
MCP client waits for a server to start, so the first session reports the
server as failed ("Connection closed"). Build it once beforehand and every
start after that is instant:

```bash
cargo build --release --bin devtool-mcp-server --manifest-path src-tauri/Cargo.toml
```

To register it manually instead (e.g. globally, with `--scope user`):

```bash
claude mcp add devtool --scope user -- cargo run --quiet --release --bin devtool-mcp-server --manifest-path /absolute/path/to/developer-desktop-utils/src-tauri/Cargo.toml
```

Or build once and point at the plain binary:

```bash
cargo build --release --bin devtool-mcp-server --manifest-path src-tauri/Cargo.toml
claude mcp add devtool -- /absolute/path/to/developer-desktop-utils/src-tauri/target/release/devtool-mcp-server
```

## Tools

Requests & running:

| Tool | Does |
|---|---|
| `list_collections` | Tree of every collection (id/name/method/url only). |
| `get_collection` | One collection's own script/auth/headers/variables, plus a summarized item tree (id/name/method/url — not every request's full body/script/tests, which would multiply token cost with collection size). |
| `get_request` | Full definition of one request. |
| `update_request` | Patch a request — url, method, params, headers, body, auth, **script** (pre/post-request), tests, assertions, settings: any subset. For the nested fields (`script`, `auth`, `body`, `settings`) a partial object merges onto the existing one instead of replacing it — e.g. `patch: { script: { req: "..." } }` changes only the pre-request script and leaves the post-response script (`res`) as-is. |
| `create_request` | Add a new request to a collection/folder. |
| `search_requests` | Find saved requests by name, URL, method or folder. |
| `send_request` | Send a request without saving it (it still lands in History). |
| `run_collection` | Run a collection or folder in order, like one Runner iteration: one row per request. Reports progress, and stops after `maxSeconds` (105 unless the client asks for more, at most 1,500). |
| `import_requests` | Import a cURL command, Postman collection or environment, OpenAPI spec or Bruno request from its text. Scripts are left out; import the file in the app to review and keep them. |
| `list_history` / `get_history_entry` | What was sent lately, and one of those with its response. `bodyOffset` reads on in a long body. |
| `run_request` | Actually send a request — pre-request script → send → post-response script → tests/assertions → History. Response bodies over 20,000 chars come back in parts (`bodyTruncated`/`bodyFullLength`): `get_history_entry` with the answer's `historyId` and `bodyNextOffset` reads on; binary responses omit the base64 payload (`bodyBase64Omitted`); console logs are capped at 200 entries (`logsTruncated`/`logsFullCount`) with each entry cut at 2,000 chars — all since raw/unbounded output isn't useful to an MCP client and is expensive in tokens. |

Folders & tree structure:

| Tool | Does |
|---|---|
| `add_folder` | Create a folder in a collection (optionally nested). |
| `rename_item` | Rename a request or folder. |
| `delete_item` | Delete a request or a folder (and its contents). |
| `clone_item` | Duplicate a request or folder as a sibling. |
| `move_item` / `copy_item` | Move or copy a request/folder to a new spot in the tree. |

Collections:

| Tool | Does |
|---|---|
| `add_collection` / `rename_collection` / `delete_collection` / `clone_collection` | Collection lifecycle. |
| `set_collection_variables` | Replace a collection's Collection Variables. |
| `set_node_script` | Set the pre/post-request **script** a collection or folder passes down to its requests (`nodeId=null` = the collection root). Same partial-merge behavior as `update_request`'s `patch.script` — pass just `{ req: "..." }` to change one side only. |
| `set_node_auth` | Set the auth a collection or folder passes down to requests with `auth.type: "inherit"`. Same partial-merge behavior as `update_request`'s `patch.auth`. |
| `set_node_headers` | Set the headers a collection or folder adds to every request under it. |

Environments:

| Tool | Does |
|---|---|
| `list_environments` / `get_environment` | Read environments and their variables. |
| `add_environment` / `duplicate_environment` / `delete_environment` / `import_environment` | Environment lifecycle. Omit `collectionId` for a global environment, or pass one to scope it to that collection (Bruno-style) — a collection can have any number of its own scoped environments. |
| `update_environment` | Patch an environment — `variables` replaces the entire array, `name` renames it, `collectionId` moves it between global and a collection's scope. |
| `set_environment_variable` / `delete_environment_variable` | Add/edit or remove ONE variable by key, leaving the rest of the environment untouched — cheaper than resending the whole `variables` array through `update_environment` for a small change. |
| `set_active_environment` | Activate an environment, globally or for one collection. |

A request's own script/auth/headers/body/tests/assertions all live on the
request itself — edit those through `update_request`'s `patch`, not the
`set_node_*` tools (those are only for what a collection/folder passes down).

Mock Server:

| Tool | Does |
|---|---|
| `mock_get_config` | Bind (host/port), fallback response, running status, and a summarized stub list (id/enabled/name/method/path/mode/status — not matchers/headers/body/script). |
| `mock_get_stub` | One stub's full definition. |
| `mock_add_stub` / `mock_update_stub` / `mock_delete_stub` / `mock_duplicate_stub` | Stub lifecycle. `mock_update_stub` takes a partial-Stub `patch`, same shape as `update_request`. |
| `mock_move_stub` | Reorder a stub up/down — stub order matters, first match wins. |
| `mock_set_fallback` | Patch the "no stub matched" response (status/body/content-type). |
| `mock_set_bind` | Set host/port for the next `mock_start` (doesn't hot-swap a running server). |
| `mock_start` / `mock_stop` / `mock_status` | Server lifecycle. `mock_start` uses the current stub list + bind address. |
| `mock_test_script` | Run a stub's Rhai response script against a synthetic request — for iterating before saving it. |
| `mock_get_request_log` | Recent requests the server handled (newest first, capped, bodies truncated past 5,000 chars). |
| `mock_clear_request_log` | Clear the request log. |

Plugins (when installed; their tools come with them, see each plugin's
`mcpTools.ts` in developer-desktop-miniapp):

| Plugin | Tools |
|---|---|
| Redis (`redis_*`), Kafka (`kafka_*`), RabbitMQ (`rabbit_*`) | Connections, and with a current version of the plugin their data: keys and values, topics, messages and consumer groups, queues and messages. |
| Containers (`container_*`) | Connections, containers, logs, stats and images. |

Tools without state:

| Tool | Does |
|---|---|
| `codec_encode` / `codec_decode` | Encode/decode with one of 14 codecs: base64, base62, rot13, url, html, quoted-printable, huffman, rle, morse, punycode, hex, octal, binary, decimal. |
| `hash_compute` | Hash text. Omit `algorithm` for every algorithm at once (md5, ripemd160, sha1, sha224, sha256, sha384, sha512, sha3-256, sha3-512); pass one for just that hash. |
| `hash_hmac` | Compute an HMAC (md5, ripemd160, sha1, sha224, sha256, sha384, or sha512 — SHA-3 has no dedicated per-length HMAC function). |
| `encrypt_text` / `decrypt_text` | Encrypt/decrypt with a caller-supplied passphrase. `aes-gcm` is recommended (PBKDF2-SHA256 600k-round stretching, authenticated); `aes-cbc`/`ctr`/`ecb`/`cfb`/`ofb`, `tripledes`, `rabbit` exist for crypto-js interop only. |
| `jwt_decode` | Decode a JWT's header and payload — does NOT verify the signature. |
| `json_format` / `json_minify` / `json_to_string` / `json_validate` | Pretty-print, minify, re-escape as a string literal, or validate JSON — all accept a lenient superset (comments, trailing commas, single quotes, unquoted keys), same parser the UI uses. |
| `jwt_verify` / `jwt_sign` | Verify a JWT with a key, or make one. |
| `data_convert` | Convert between JSON, YAML, TOML, XML and .properties. |
| `time_convert` | Convert between Unix time, UTC and a time zone. |
| `cron_next_runs` | When a Linux, Spring or Quartz cron expression runs next. |
| `dns_lookup` | DNS records of a public name, asked at Cloudflare, Google, Quad9 or AdGuard. |
| `list_ports` | Which programs listen on which ports, or who uses one port. |

About MCP itself:

| Tool | Does |
|---|---|
| `devtool_mcp_status` | What is on, the level of every tool and plugin, and why one does not answer. Works with MCP turned off. |
| `devtool_mcp_limit_tool` | Lower a tool to read only or off. |

Reference:

| Tool | Does |
|---|---|
| `get_scripting_reference` | Read-only, covers both tools. API Client: the `dt`/`req`/`res`/`pm` JS scripting API, variable precedence, Assertion operators, and the `Auth`/`RequestBody`/`RequestSettings`/`KeyValue` field shapes `update_request`/`set_node_auth`/`set_node_headers` expect. Mock Server: the Rhai response-script API (a separate language from the API Client's) and the `Stub`/`Matcher`/`MockConfig` field shapes the `mock_*` tools expect. Answered locally — no bridge round-trip, works even with the app closed. Call it before writing or editing a script, auth, assertions, or a stub. |

## Troubleshooting

- **"DevTool isn't open"**: open it and repeat the call; the client needs no
  restart.
- **"The user made … read-only" / "turned off"**: the level in Settings → MCP.
- **A plugin's first call does not finish**: DevTool asks whether the plugin's
  program may run, in a window of its own. Answer it, then repeat the call.
- **A plugin's tools are missing**: Settings → MCP shows why under the plugin's
  name. Usually it is hidden, or needs an update to answer while closed.
- **A client shows no DevTool tools**: start a new session after connecting. In
  Claude Code, `/mcp` shows the server's state.
- **macOS: clicking DevTool does nothing (no bounce, no window)**: an MCP
  session started by a very old version still runs from inside the app bundle.
  Run `pkill -f devtool-mcp-server`, open DevTool, then reconnect the clients.
