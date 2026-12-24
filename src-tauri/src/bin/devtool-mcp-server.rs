// devtool-mcp-server: MCP stdio server shipped as a Tauri sidecar
// (`bundle.externalBin`), so MCP clients can use DevTool without Node.js.
//
// It runs as a separate process launched by the MCP client. It finds the
// running app through `<app_data_dir>/mcp-bridge.json` (port and token
// written by mcp_bridge.rs) and has no compiled-in tool list: tools come
// from the bridge's `GET /tools` on every `list_tools`, and calls are
// forwarded to `POST /call`. `get_scripting_reference` is the one tool
// answered locally. See mcp_bridge.rs for the design.
//
// While the app is closed it lists the tools it saw last, so a client started
// before DevTool has them from the start and only needs the app to be opened.
//
// The MCP protocol comes from rmcp. The bridge client is a minimal HTTP/1.1
// client over `TcpStream`, since only two request shapes are needed.

#[cfg(unix)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
#[path = "../mcp_copy.rs"]
mod mcp_copy;

use std::future::Future;
use std::path::PathBuf;
use std::time::Duration;

use rmcp::model::{
    CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, ErrorData as McpError,
    Implementation, ListToolsResult, PaginatedRequestParams, ServerCapabilities, ServerConfig, Tool,
    ToolAnnotations,
};
use rmcp::service::RequestContext;
use rmcp::transport::io::stdio;
use rmcp::{RoleServer, ServerHandler, ServiceExt};

use serde::Deserialize;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

// Must match `identifier` in tauri.conf.json; app_data_dir is derived
// from it.
const APP_IDENTIFIER: &str = "com.desktop-devtool-app";
// The bridge's own 120s timeout plus slack for the local round trip.
const CALL_TIMEOUT: Duration = Duration::from_secs(125);

const APP_CLOSED: &str = "DevTool isn't open. Ask the user to open the DevTool app, then call this again; no other setup is needed.";

// ── locating the running app ─────────────────────────────────────────────

// Mirrors Tauri's app_data_dir() per platform; this process has no
// AppHandle to ask.
fn app_data_dir() -> PathBuf {
    #[cfg(target_os = "macos")]
    {
        let home = std::env::var("HOME").unwrap_or_default();
        PathBuf::from(home).join("Library/Application Support").join(APP_IDENTIFIER)
    }
    #[cfg(target_os = "windows")]
    {
        let appdata = std::env::var("APPDATA").unwrap_or_default();
        PathBuf::from(appdata).join(APP_IDENTIFIER)
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let base = std::env::var("XDG_DATA_HOME").unwrap_or_else(|_| {
            let home = std::env::var("HOME").unwrap_or_default();
            format!("{home}/.local/share")
        });
        PathBuf::from(base).join(APP_IDENTIFIER)
    }
}

#[derive(Deserialize)]
struct BridgeInfo {
    port: u16,
    token: String,
}

fn read_bridge_info() -> Result<BridgeInfo, String> {
    let path = app_data_dir().join("mcp-bridge.json");
    let text = std::fs::read_to_string(&path).map_err(|_| APP_CLOSED.to_string())?;
    serde_json::from_str(&text)
        .map_err(|_| "DevTool's MCP bridge file is malformed — restart the app.".to_string())
}

// Decodes an HTTP/1.1 chunked body. Malformed input stops decoding; the
// caller's JSON parse then reports the error.
fn dechunk(input: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(input.len());
    let mut pos = 0;
    while pos < input.len() {
        let Some(line_end) = input[pos..].windows(2).position(|w| w == b"\r\n") else { break };
        let size_line = String::from_utf8_lossy(&input[pos..pos + line_end]);
        let Ok(size) = usize::from_str_radix(size_line.trim(), 16) else { break };
        pos += line_end + 2;
        if size == 0 {
            break;
        }
        if pos + size > input.len() {
            break;
        }
        out.extend_from_slice(&input[pos..pos + size]);
        pos += size + 2; // skip the chunk's trailing \r\n
    }
    out
}

async fn http_post_json(port: u16, token: &str, client: &str, body: &Value) -> Result<Value, String> {
    let payload = serde_json::to_vec(body).map_err(|e| e.to_string())?;
    let request = format!(
        "POST /call HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nAuthorization: Bearer {token}\r\nX-DevTool-Client: {client}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        payload.len(),
    );
    let json = http_request(port, request.as_bytes(), Some(&payload)).await?;
    if let Some(err) = json.get("error").and_then(|e| e.as_str()) {
        return Err(err.to_string());
    }
    Ok(json.get("result").cloned().unwrap_or(Value::Null))
}

// GET request whose response is a bare JSON value (no {result}/{error}
// envelope); used for `GET /tools`.
async fn http_get_json(port: u16, token: &str, path: &str) -> Result<Value, String> {
    let request = format!(
        "GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}\r\nConnection: close\r\n\r\n",
    );
    http_request(port, request.as_bytes(), None).await
}

async fn http_request(port: u16, head: &[u8], body: Option<&[u8]>) -> Result<Value, String> {
    let mut stream = tokio::time::timeout(Duration::from_secs(5), TcpStream::connect(("127.0.0.1", port)))
        .await
        .map_err(|_| format!("Timed out connecting to DevTool on 127.0.0.1:{port}."))?
        // Nothing listens on the port of the last launch: the app was quit.
        .map_err(|_| APP_CLOSED.to_string())?;

    stream.write_all(head).await.map_err(|e| e.to_string())?;
    if let Some(payload) = body {
        stream.write_all(payload).await.map_err(|e| e.to_string())?;
    }

    let mut raw = Vec::new();
    tokio::time::timeout(CALL_TIMEOUT, stream.read_to_end(&mut raw))
        .await
        .map_err(|_| "Timed out waiting for DevTool's response.".to_string())?
        .map_err(|e| e.to_string())?;

    let split_at = raw
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .ok_or_else(|| "Malformed HTTP response from DevTool's MCP bridge.".to_string())?;
    let (head, rest) = raw.split_at(split_at);
    let raw_body = &rest[4..];
    let head_str = String::from_utf8_lossy(head);
    let status: u16 = head_str
        .lines()
        .next()
        .unwrap_or("")
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    // axum sends Content-Length for JSON, but accept chunked bodies too.
    let is_chunked = head_str
        .lines()
        .any(|l| l.to_ascii_lowercase().starts_with("transfer-encoding") && l.to_ascii_lowercase().contains("chunked"));
    let body_bytes = if is_chunked { dechunk(raw_body) } else { raw_body.to_vec() };

    let json: Value = serde_json::from_slice(&body_bytes)
        .map_err(|_| format!("DevTool's MCP bridge returned a non-JSON response (HTTP {status})."))?;

    if !(200..300).contains(&status) {
        let msg = json.get("error").and_then(|e| e.as_str()).unwrap_or("");
        return Err(if msg.is_empty() {
            format!("DevTool's MCP bridge returned HTTP {status}.")
        } else {
            msg.to_string()
        });
    }
    Ok(json)
}

async fn call_bridge(tool: &str, args: Value, client: &str) -> Result<Value, String> {
    let info = read_bridge_info()?;
    http_post_json(info.port, &info.token, client, &json!({ "tool": tool, "args": args })).await
}

// Static reference for the API Client (JS) and Mock Server (Rhai) script
// APIs and the field shapes their patch-style tools take. Sources of
// truth: apiclient/runtime.ts and types.ts; mockserver.rs (`req_to_rhai`,
// `run_script`) and mockserver/types.ts. Served as its own tool, locally,
// so its size is only spent when a caller asks for it.
const SCRIPTING_REFERENCE: &str = r#"# DevTool API Client — scripting & field-shape reference

Pre/post-request scripts are plain JS (Bruno-shaped API, own naming — see
"Naming: dt, not bru" below), run sandboxed. A request's own script/auth/
headers live on the request itself (patch via update_request); a
collection/folder's inherited script/auth/headers are set via
set_node_script/set_node_auth/set_node_headers (nodeId=null = collection
root, nodeId=<folderId> = that folder). A request's own header/auth of the
same name overrides what it inherits; auth.type="inherit" pulls from the
nearest ancestor's auth.

## Naming: dt, not bru
This engine's variable/flow-control global is `dt` — same shape as Bruno's
own `bru` (getCollectionVar, setEnvVar, interpolate, setNextRequest, sleep,
...), different name, so it reads as this app's own primitive rather than
something borrowed from another app. A script written against real Bruno
that calls `bru.*` will NOT work here — there is no `bru` compatibility
alias, only `dt`. Postman's `pm.*`/`postman.*` shim is unaffected by this
and still uses Postman's own real names, for import compatibility with
scripts written against Postman.

## Execution order (one send)
inherited pre-request scripts (collection, then folder, outer to inner) ->
the request's own pre-request script -> the HTTP send -> the request's own
post-response script -> inherited post-response scripts -> the test script
-> declarative assertions. A pre-request failure stops the send entirely (a
request built by a script that threw is not worth sending); a
post-response/test/assertion failure is recorded and everything after it
still runs.

## Variable precedence (both {{var}} substitution and dt.getVars())
collectionVar < globalEnv < collectionEnv < data-file row < request-local (setVar)
{{$guid}}, {{$timestamp}}, {{$isoTimestamp}}, {{$randomInt}}, {{$randomEmail}} and other
Postman-style generated names get a new value for each use on every send.
(Vault is intentionally excluded from this whole MCP surface.)

## dt.* — variables & flow control (available in both req/res scripts)
- getCollectionVar(k) / setCollectionVar(k, v) / hasCollectionVar(k) / deleteCollectionVar(k)
- getEnvVar(k, scope?) / setEnvVar(k, v, scope='collection') / hasEnvVar(k, scope?) / deleteEnvVar(k, scope='collection')
  scope is 'collection' | 'global'; a read with no scope falls through collection -> global.
- getEnvName(scope?)  — active environment's name
- getCollectionVars() / getEnvVars(scope?) — every variable of that store
- getVar(k) / setVar(k, v) / hasVar(k) / deleteVar(k) — for this request only, never saved
- getIterationData(k) — current data-file row (data-driven runs only)
- interpolate(text)   — expands {{tokens}} exactly like the send pipeline
- getVars()           — merged VarMap at current precedence
- setNextRequest(name | null) — Runner flow control (ignored for a single Send)
- sleep(ms)           — pauses the script; rejects if the send is cancelled

## req.* — pre-request script only (mutates the outgoing request draft)
url / method (getters), getName(), getUrl()/setUrl(url), getMethod()/setMethod(m),
getHeaders()/getHeader(name)/setHeader(name, value)/deleteHeader(name),
getParams()/getParam(name)/setParam(name, value)/deleteParam(name),
getTimeout()/setTimeout(ms), setMaxRedirects(n), disableRedirects(),
getBody() (parses JSON body mode), setBody(data) (object -> JSON body, else text body)

## res.* — post-response script / test / assert only
status, statusText, headers, body (getters); responseTime;
getStatus()/getStatusText()/getHeader(name)/getHeaders()/getBody()/setBody(v)/
getResponseTime()/getSize()/getContentType()/getUrl()/isOk()

## test(name, fn) + expect(actual, message?) — Chai-style BDD subset
Chains (no-ops): to/be/been/is/that/which/and/has/have/with/of/at/itself/deep/own/nested/any/all, .not (negates)
Terminal matchers: .equal(v) .eql(v) .a(type)/.an(type) .above(n) .least(n) .below(n) .most(n)
.include(v)/.contain(v) .match(re) .lengthOf(n) .property(name, value?) .keys(...names)
.oneOf(list) .closeTo(n, delta)/.approximately(n, delta) .greaterThan(n)/.lessThan(n)
.instanceOf(ctor) .throw(expected?)/.throws(expected?)
Getters: .ok .true .false .null .undefined .exist .NaN .finite .empty

## assert.* — Chai `assert` style (callable: assert(cond, msg))
ok/isOk, isNotOk, fail, equal, notEqual, strictEqual, notStrictEqual, deepEqual,
notDeepEqual, isTrue, isFalse, isNull, isNotNull, isUndefined, isDefined, exists,
isArray, isString, isNumber, isBoolean, isObject, isFunction, include, match,
lengthOf, typeOf

## pm.* / postman.* — Postman-compatibility shim (for imported Postman scripts)
pm.test, pm.expect — same as test()/expect() above
pm.environment.{get,set,has,unset,clear,toObject,name,replaceIn(text)} — the active Collection env,
  or the active Global env when no Collection env is active
pm.variables.{get,set,has,unset,toObject,replaceIn(text)} — reads every scope; writes last for this request only
pm.collectionVariables.{get,set,has,unset,clear,toObject}
pm.globals.{get,set,has,unset,clear,toObject} — global env
pm.iterationData.get(k)
pm.request — same as req.*, plus headers.{add,upsert,get,has,remove,toObject} and body.{raw,update(v)}
pm.sendRequest — not supported; throws with a message saying so
postman.{get,set,clear}EnvironmentVariable, postman.{get,set,clear}GlobalVariable, postman.getResponseHeader (legacy form)
pm.execution.setNextRequest(name)  |  postman.setNextRequest(name) (legacy form)
pm.response — code, status, responseTime, responseSize, json(), text(), size(),
  headers.get(name)/has(name), to.have.status(n|text)/header(name, value?)/body(text?)/jsonBody(),
  to.be.ok/success/redirection/clientError/serverError/error/accepted/badRequest/unauthorized/forbidden/notFound

console.log/info/warn/error/debug/trace/dir/table(v) are all available and captured as script logs.

## require(name) — curated bundled modules (never require(anything))
'crypto-js', 'uuid', 'nanoid', 'lodash', 'jwt-decode' ({ jwtDecode }), 'dayjs', 'jose',
'jsonwebtoken', 'ajv', 'xml2js', 'cheerio' — the same set Postman's and Bruno's own
script sandboxes bundle.

'jose' is exposed with its native API (SignJWT, jwtVerify, importPKCS8, importSPKI,
generateKeyPair, ...) — see https://github.com/panva/jose for the full surface.

'jsonwebtoken' is a same-shaped shim over 'jose' (the real npm package is Node-only —
crypto/Buffer — and cannot run in this app's webview at all): { sign, verify, decode,
JsonWebTokenError, TokenExpiredError, NotBeforeError }. Two deliberate differences
from the real package:
- sign(payload, secretOrPrivateKeyPem, opts) and verify(token, secretOrPublicKeyPem, opts)
  are both async (await them) — Web Crypto has no synchronous signing API.
- verify() REQUIRES opts.algorithms (e.g. { algorithms: ['HS256'] }) — the token's own
  "alg" header is never trusted to pick the algorithm, since that is exactly how
  algorithm-confusion attacks work.
Supported algorithms: HS256/384/512 (secretOrPrivateKeyPem is a plain string/Uint8Array
secret), RS256/384/512 and PS256/384/512 and ES256/384/512 and EdDSA (secretOrPrivateKeyPem
must be a PEM string — PKCS8 "-----BEGIN PRIVATE KEY-----" to sign, SPKI
"-----BEGIN PUBLIC KEY-----" to verify). sign()'s numeric expiresIn/notBefore are seconds
from now (a duration), matching the real package — NOT an absolute Unix timestamp.

'ajv' is the class itself (const Ajv = require('ajv'); new Ajv().compile(schema)),
matching Postman/Bruno's own require('ajv') shape — use it to schema-validate a JSON
response body. 'xml2js' (parseString/parseStringPromise) parses an XML/SOAP response
into a plain object. 'cheerio' (require('cheerio').load(html)) queries/scrapes an HTML
response with a jQuery-like API. 'nanoid' is { nanoid, customAlphabet } — a second,
shorter/URL-safe id generator alongside 'uuid'.

## Declarative Assertions (the request's `assertions` array — NOT run as JS)
Each row: { expr, operator, value, enabled }. `expr` is a restricted expression
language over `res`/`req`/`dt` — property paths, indices, one level of method
calls, literals, arithmetic/comparison/logical operators (e.g. `res.status`,
`res.body.items[0].id`, `res.status === 200`) — no assignment, no arbitrary code.
operator is one of: equals, notEquals, gt, gte, lt, lte, in, notIn, contains,
notContains, length, matches, notMatches, startsWith, endsWith, between,
isEmpty, isNotEmpty, isNull, isUndefined, isDefined, isTruthy, isFalsy, isJson,
isNumber, isString, isBoolean, isArray (the isX/is*Empty/isTruthy/isFalsy family
and isDefined/isUndefined/isNull take no `value`).

## Field shapes for update_request's patch / set_node_auth / set_node_headers

KeyValue (params/headers/form rows, and env/collection variables):
{ id, key, value, enabled, kind?: 'text'|'file', contentType?, fileName?, fileType?, fileContent?(base64), secret? }
`secret: true` (env variables only) masks the value in the UI and keeps it out
of generated code/cURL/history — this is the UI's own scoping, unrelated to
and much weaker than the Vault, which this MCP surface never exposes at all.

RequestBody: { mode: 'none'|'json'|'xml'|'text'|'sparql'|'graphql'|'multipart'|'urlencoded'|'file',
  raw, form: KeyValue[], graphql?: { query, variables }, fileName?, fileType?, fileContent?(base64) }

Auth: { type: 'none'|'inherit'|'bearer'|'basic'|'digest'|'apikey'|'oauth2',
  token, username, password,
  apiKey: { key, value, placement: 'header'|'query' },
  oauth2: { grantType: 'client_credentials'|'password', tokenUrl, clientId, clientSecret, scope, username, password } }

RequestSettings: { encodeUrl, followRedirects, maxRedirects, timeout, tags: string[], verifyTls }

RequestScript: { req: string, res: string }  — pre-request / post-response JS source

---

# Mock Server — scripting & field-shape reference (separate engine from the API Client's)

A stub's response is either `mode: "static"` (fixed status/headers/body) or
`mode: "script"`, whose `script` is Rhai — NOT JavaScript, and NOT the same
sandbox/API as the API Client's dt/req/res above. Use mock_test_script to run
one against a sample request before saving it via mock_add_stub/mock_update_stub.

## The `req` object available to a script
#{ method, path, body, query: #{...}, headers: #{...}, params: #{...} }
(`params` = path placeholders matched from the stub's `path`, e.g. `/users/:id`.)
All values are strings; `query`/`headers`/`params` are Rhai maps (`#{...}`), so
read a key with `req.query["name"]` (bracket indexing, not dot-access, since
the key is data not a fixed identifier).

## Return value
Either a plain string (used as the response body, status 200), or a map:
#{ status: 201, headers: #{ "content-type": "application/json" }, body: "..." }
`status` defaults to 200 if omitted; `headers` and `body` are optional (body
defaults to empty). A script that throws/errors produces a 500 with the error
as the body — mock_test_script's `error` field surfaces this directly instead.

Rhai syntax notes for a JS-fluent caller: maps are `#{ key: value }` (not
`{}`), string interpolation is `` `${var}` `` inside backticks, and there is no
`===`/`!==` (`==`/`!=` only).

## Field shapes for mock_add_stub/mock_update_stub's patch, mock_set_fallback, mock_set_bind

Stub: { id, enabled, name, method: 'ANY'|'GET'|'POST'|'PUT'|'PATCH'|'DELETE'|'HEAD'|'OPTIONS',
  path, matchers: Matcher[], mode: 'static'|'script', status, headers: KeyValue[],
  body, bodyType: 'text'|'json'|'base64', fileName, script, delayMs }
`path` supports `:param` placeholders (e.g. `/users/:id`), readable from
scripts via `req.params` and matchable via a `path`-target Matcher. `bodyType`
only governs how `body` is interpreted/served in static mode (`base64` sets
Content-Disposition from `fileName`); it has no effect in script mode, where
the script's returned `body` is always sent as-is. `delayMs` artificially
delays the response (simulating latency).

Matcher: { id, target: 'query'|'header'|'body'|'path', op: 'equals'|'contains'|'regex'|'exists',
  key, value }. All of a stub's enabled matchers must pass for it to match; a
stub with none matches every request to its method+path. For a `body` target,
an empty `key` matches the whole body as text; a non-empty `key` is a dotted
JSON field path (e.g. `user.name`, `tags.1`) evaluated against the parsed
JSON body. `exists` ignores `value`.

MockConfig-level fields (mock_get_config / mock_set_fallback / mock_set_bind):
host, port (bind address — mock_set_bind, takes effect on the next mock_start),
notFoundStatus, notFoundBody, notFoundContentType (the fallback response for
when no stub matches — mock_set_fallback).
"#;


/// The client's name and version for DevTool's activity list, as one header
/// value: printable ASCII only, so it can never break out of its line.
fn client_label(name: &str, version: &str) -> String {
    format!("{name} {version}").chars().filter(|c| c.is_ascii_graphic() || *c == ' ').take(60).collect::<String>().trim().to_string()
}

async fn call_tool(name: &str, args: Value, client: &str) -> CallToolResult {
    match call_bridge(name, args, client).await {
        // Compact JSON: indentation only costs tokens.
        Ok(v) => {
            let text = serde_json::to_string(&v).unwrap_or_else(|_| v.to_string());
            CallToolResult::success(vec![ContentBlock::text(text)])
        }
        Err(e) => CallToolResult::error(vec![ContentBlock::text(e)]),
    }
}

// ── dynamic tool catalogue ───────────────────────────────────────────────
// Fetched on every `list_tools()` call so tools registered after this
// process started still appear.
async fn fetch_registered_tools() -> Result<Vec<Tool>, String> {
    let info = read_bridge_info()?;
    let json = http_get_json(info.port, &info.token, "/tools").await?;
    let entries = json.as_array().cloned().unwrap_or_default();
    if !entries.is_empty() {
        remember_tools(&tool_cache(), &json);
    }
    Ok(normalize_tools(entries))
}

fn tool_cache() -> PathBuf {
    app_data_dir().join("mcp").join("tools.json")
}

/// Keeps the list for a session that starts while the app is closed.
/// Best-effort: without it such a session waits for `list_changed`.
fn remember_tools(path: &std::path::Path, tools: &Value) {
    let text = tools.to_string();
    if std::fs::read_to_string(path).is_ok_and(|old| old == text) {
        return;
    }
    let Some(dir) = path.parent() else { return };
    let tmp = dir.join(format!(".tools.json.{}", std::process::id()));
    let written = std::fs::create_dir_all(dir)
        .and_then(|()| std::fs::write(&tmp, text))
        .and_then(|()| std::fs::rename(&tmp, path));
    if let Err(e) = written {
        let _ = std::fs::remove_file(&tmp);
        eprintln!("devtool-mcp-server: could not keep the tool list ({e})");
    }
}

fn remembered_tools(path: &std::path::Path) -> Vec<Tool> {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<Vec<Value>>(&text).ok())
        .map(normalize_tools)
        .unwrap_or_default()
}

/// Turns the bridge's entries into tools every MCP client accepts. Clients
/// validate `tools/list` as a whole: one tool whose `inputSchema` lacks
/// `"type": "object"` makes the client reject the entire list ("Invalid
/// result for tools/list") and show no tools at all. Entries come from any
/// registered plugin, so they are repaired here, or dropped with a note on
/// stderr (which MCP clients log) when they cannot be: no name, or a name
/// already taken.
fn normalize_tools(entries: Vec<Value>) -> Vec<Tool> {
    let mut seen = std::collections::HashSet::new();
    let mut tools = Vec::with_capacity(entries.len());
    for def in entries {
        let Some(name) = def.get("name").and_then(Value::as_str).filter(|n| !n.is_empty()) else {
            eprintln!("devtool-mcp-server: skipped a registered tool without a name");
            continue;
        };
        if name == "get_scripting_reference" || !seen.insert(name.to_string()) {
            eprintln!("devtool-mcp-server: skipped duplicate tool `{name}`");
            continue;
        }
        let description = def.get("description").and_then(Value::as_str).unwrap_or("").to_string();
        let schema = normalize_input_schema(name, def.get("inputSchema"));
        let mut tool = Tool::new(name.to_string(), description, schema);
        // DevTool itself always sends well-formed hints; anything else is
        // left out rather than failing the whole list.
        tool.annotations = def.get("annotations").and_then(|a| serde_json::from_value(a.clone()).ok());
        tools.push(tool);
    }
    tools
}

/// An object schema with `type: "object"`, as MCP requires of `inputSchema`.
/// A schema that only forgot `type` keeps its properties; one that describes
/// something other than an object (or is not a schema at all) becomes an
/// open object, so the tool stays callable and the app validates arguments.
fn normalize_input_schema(name: &str, schema: Option<&Value>) -> serde_json::Map<String, Value> {
    let open_object = || {
        json!({ "type": "object", "properties": {}, "additionalProperties": true })
            .as_object()
            .cloned()
            .unwrap_or_default()
    };
    let Some(Value::Object(schema)) = schema else {
        if schema.is_some() {
            eprintln!("devtool-mcp-server: tool `{name}` has an inputSchema that is not an object; accepting any arguments");
        }
        return open_object();
    };
    let mut schema = schema.clone();
    match schema.get("type") {
        Some(Value::String(t)) if t == "object" => {}
        None => {
            schema.insert("type".into(), json!("object"));
        }
        Some(_) => {
            eprintln!("devtool-mcp-server: tool `{name}` takes a non-object inputSchema; accepting any arguments");
            return open_object();
        }
    }
    if schema.get("properties").is_some_and(|p| !p.is_object()) {
        schema.remove("properties");
    }
    if let Some(required) = schema.get("required") {
        let names: Vec<Value> = required
            .as_array()
            .map(|r| r.iter().filter(|v| v.is_string()).cloned().collect())
            .unwrap_or_default();
        if names.is_empty() {
            schema.remove("required");
        } else {
            schema.insert("required".into(), Value::Array(names));
        }
    }
    schema
}

/// What the bridge currently offers, as one comparable string; empty while
/// the app is closed or the bridge does not answer.
async fn registered_tools_signature() -> String {
    match read_bridge_info() {
        Ok(info) => http_get_json(info.port, &info.token, "/tools")
            .await
            .map(|v| v.to_string())
            .unwrap_or_default(),
        Err(_) => String::new(),
    }
}

const TOOL_LIST_POLL: Duration = Duration::from_secs(3);

/// Polls the bridge and tells the client to re-list tools whenever the set
/// changes: the app opening or closing, a tool screen mounting, a plugin
/// being installed or switched off. Ends when the client disconnects.
async fn watch_tool_list(peer: rmcp::service::Peer<RoleServer>) {
    let mut last = registered_tools_signature().await;
    loop {
        tokio::time::sleep(TOOL_LIST_POLL).await;
        let current = registered_tools_signature().await;
        if current != last {
            last = current;
            if peer.notify_tool_list_changed().await.is_err() {
                return;
            }
        }
    }
}

// Listed even when the bridge is unreachable, since it is answered locally.
fn scripting_reference_tool() -> Tool {
    Tool::new(
        "get_scripting_reference",
        "API Client pre/post-request scripting API (dt/req/res/pm/expect/assert) and Mock \
         Server response-script API (Rhai), plus the field shapes every patch-style tool in \
         both takes (KeyValue, RequestBody, Auth, RequestSettings, Stub, Matcher, ...). \
         Static reference — always answers, no running app or open tool required.",
        json!({ "type": "object", "properties": {} }).as_object().cloned().unwrap_or_default(),
    )
    .with_annotations(ToolAnnotations::new().read_only(true))
}

#[derive(Clone)]
struct DevToolServer;

impl ServerHandler for DevToolServer {
    fn get_info(&self) -> ServerConfig {
        // `listChanged`: MCP clients list tools once at connect, so without
        // it a client started before the app (or before a plugin registers)
        // would only ever see get_scripting_reference. `watch_tool_list`
        // sends the notification.
        ServerConfig::new(ServerCapabilities::builder().enable_tools().enable_tool_list_changed().build())
            .with_instructions(
                "DevTool is the user's desktop app for developer work: an API client, a mock \
                 server, and plugins for Redis, Kafka, RabbitMQ and containers, plus encoding, \
                 JSON, JWT, time and port tools. Every tool answers while the app is open, \
                 whatever is on its screen; if a call says that DevTool isn't open, ask the user \
                 to open it and try again. Start with devtool_mcp_status when something does not \
                 answer. The user decides in DevTool (Settings → MCP) whether each tool is off, \
                 read-only or fully available to you: a refusal that says so is their choice, so \
                 tell them instead of working around it. Call get_scripting_reference before you \
                 write API Client or Mock Server scripts, auth, assertions or stubs.",
            )
            .with_server_info(Implementation::new("devtool", env!("CARGO_PKG_VERSION")))
    }

    fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> impl Future<Output = Result<ListToolsResult, McpError>> + Send + '_ {
        async move {
            // App closed, or still opening: the tools it had last time.
            // Calling one waits for the app, or says that it has to be opened.
            let mut tools = fetch_registered_tools().await.unwrap_or_default();
            if tools.is_empty() {
                tools = remembered_tools(&tool_cache());
            }
            tools.push(scripting_reference_tool());
            Ok(ListToolsResult { tools, ..Default::default() })
        }
    }

    fn call_tool(
        &self,
        request: CallToolRequestParams,
        context: RequestContext<RoleServer>,
    ) -> impl Future<Output = Result<CallToolResponse, McpError>> + Send + '_ {
        async move {
            if request.name.as_ref() == "get_scripting_reference" {
                return Ok(CallToolResult::success(vec![ContentBlock::text(SCRIPTING_REFERENCE)])
                    .into());
            }
            let args = request.arguments.clone().map(Value::Object).unwrap_or_else(|| json!({}));
            let client = context
                .peer
                .peer_info()
                .map(|info| client_label(&info.client_info.name, &info.client_info.version))
                .unwrap_or_default();
            Ok(call_tool(request.name.as_ref(), args, &client).await.into())
        }
    }
}

// ── leaving the app bundle (macOS) ──────────────────────────────────────
// MCP clients launch this binary from `DevTool.app/Contents/MacOS/` (it is
// the bundle's sidecar), and macOS counts any process running from there as
// DevTool itself: while an MCP client keeps one open, clicking DevTool only
// "activates" that window-less process, so the app never opens again until
// every MCP session ends. Before serving, the server therefore re-executes a
// copy of itself kept in the app data directory. `exec` keeps the pid and
// the stdio pipes, so the client never notices, and existing MCP configs
// that point into the bundle keep working.

/// Set on the re-executed copy so it never tries to move again.
#[cfg(unix)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const RELOCATED_ENV: &str = "DEVTOOL_MCP_RELOCATED";

/// Whether `exe` sits in an app bundle's `Contents/MacOS` directory.
#[cfg(unix)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn is_in_app_bundle(exe: &std::path::Path) -> bool {
    let mut dirs = exe.ancestors().skip(1).filter_map(|p| p.file_name()?.to_str());
    matches!(
        (dirs.next(), dirs.next(), dirs.next()),
        (Some("MacOS"), Some("Contents"), Some(app)) if app.ends_with(".app")
    )
}

/// Replaces this process with the copy outside the bundle. Returns only if
/// that is not needed or not possible, in which case the server simply runs
/// from where it is.
#[cfg(target_os = "macos")]
fn leave_app_bundle() {
    use std::os::unix::process::CommandExt;
    if std::env::var_os(RELOCATED_ENV).is_some() {
        return;
    }
    let Ok(exe) = std::env::current_exe() else { return };
    if !is_in_app_bundle(&exe) {
        return;
    }
    let copy = match mcp_copy::refresh(&exe, &app_data_dir().join("mcp")) {
        Ok(copy) => copy,
        Err(e) => {
            eprintln!("devtool-mcp-server: could not copy itself out of the app bundle ({e}); running from it");
            return;
        }
    };
    let err = std::process::Command::new(&copy)
        .args(std::env::args_os().skip(1))
        .env(RELOCATED_ENV, "1")
        .exec();
    eprintln!("devtool-mcp-server: could not start {} ({err}); running from the app bundle", copy.display());
}

fn main() {
    #[cfg(target_os = "macos")]
    leave_app_bundle();
    tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("tokio runtime")
        .block_on(serve());
}

async fn serve() {
    let server = DevToolServer;
    match server.serve(stdio()).await {
        Ok(service) => {
            let watcher = tokio::spawn(watch_tool_list(service.peer().clone()));
            let result = service.waiting().await;
            watcher.abort();
            if let Err(e) = result {
                eprintln!("devtool-mcp-server: {e}");
            }
        }
        Err(e) => eprintln!("devtool-mcp-server: failed to start: {e}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn only_a_bundle_sidecar_counts_as_in_the_app_bundle() {
        use std::path::Path;
        assert!(is_in_app_bundle(Path::new("/Applications/DevTool.app/Contents/MacOS/devtool-mcp-server")));
        assert!(!is_in_app_bundle(Path::new("/Users/me/Library/Application Support/x/mcp/devtool-mcp-server")));
        assert!(!is_in_app_bundle(Path::new("/repo/src-tauri/target/release/devtool-mcp-server")));
        assert!(!is_in_app_bundle(Path::new("/Applications/DevTool.app/Contents/Resources/devtool-mcp-server")));
        assert!(!is_in_app_bundle(Path::new("/opt/Contents/MacOS/devtool-mcp-server")));
    }

    fn listed(entries: Value) -> Vec<Value> {
        normalize_tools(entries.as_array().cloned().unwrap_or_default())
            .into_iter()
            .map(|t| serde_json::to_value(t).unwrap())
            .collect()
    }

    #[test]
    fn every_listed_schema_is_an_object_schema() {
        let tools = listed(json!([
            { "name": "ok", "inputSchema": { "type": "object", "properties": { "a": { "type": "string" } }, "required": ["a"] } },
            { "name": "untyped", "inputSchema": { "properties": { "a": { "type": "string" } } } },
            { "name": "empty", "inputSchema": {} },
            { "name": "null", "inputSchema": null },
            { "name": "missing" },
            { "name": "array", "inputSchema": [] },
            { "name": "string_type", "inputSchema": { "type": "string" } },
            { "name": "union_type", "inputSchema": { "type": ["object", "null"] } },
            { "name": "bad_parts", "inputSchema": { "type": "object", "properties": [], "required": "a" } },
        ]));
        assert_eq!(tools.len(), 9);
        for tool in &tools {
            assert_eq!(tool["inputSchema"]["type"], "object", "{tool}");
            let props = &tool["inputSchema"]["properties"];
            assert!(props.is_null() || props.is_object(), "{tool}");
            let required = &tool["inputSchema"]["required"];
            assert!(required.is_null() || required.as_array().unwrap().iter().all(Value::is_string), "{tool}");
        }
        // A schema that only forgot `type` keeps what it describes.
        assert_eq!(tools[0]["inputSchema"]["required"], json!(["a"]));
        assert_eq!(tools[1]["inputSchema"]["properties"]["a"]["type"], "string");
    }

    #[test]
    fn nameless_and_duplicate_tools_are_dropped() {
        let tools = listed(json!([
            { "name": "a", "description": "first" },
            { "name": "a", "description": "second" },
            { "name": "" },
            { "name": 5 },
            { "description": "no name" },
            { "name": "get_scripting_reference" },
            { "name": "b" },
        ]));
        let names: Vec<&str> = tools.iter().map(|t| t["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["a", "b"]);
        assert_eq!(tools[0]["description"], "first");
    }

    #[test]
    fn annotations_reach_the_client_and_broken_ones_do_not_break_the_list() {
        let tools = listed(json!([
            { "name": "a", "annotations": { "readOnlyHint": true, "destructiveHint": false, "title": "A" } },
            { "name": "b", "annotations": "nonsense" },
            { "name": "c" },
        ]));
        assert_eq!(tools[0]["annotations"]["readOnlyHint"], true);
        assert_eq!(tools[0]["annotations"]["destructiveHint"], false);
        assert_eq!(tools.len(), 3);
        assert!(tools[1]["annotations"].is_null() && tools[2]["annotations"].is_null());
    }

    #[test]
    fn a_session_started_while_the_app_is_closed_lists_the_last_tools() {
        let dir = std::env::temp_dir().join(format!("devtool-mcp-tools-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = dir.join("mcp/tools.json");
        assert!(remembered_tools(&path).is_empty());
        remember_tools(&path, &json!([{ "name": "redis_scan_keys", "annotations": { "readOnlyHint": true } }]));
        let tools = remembered_tools(&path);
        assert_eq!(tools.len(), 1);
        assert_eq!(tools[0].name, "redis_scan_keys");
        std::fs::write(&path, "{ damaged").unwrap();
        assert!(remembered_tools(&path).is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_client_name_cannot_add_a_header() {
        assert_eq!(client_label("claude-code", "2.1.0"), "claude-code 2.1.0");
        assert_eq!(client_label("x\r\nAuthorization: y", ""), "xAuthorization: y");
        assert_eq!(client_label("", ""), "");
    }
}
