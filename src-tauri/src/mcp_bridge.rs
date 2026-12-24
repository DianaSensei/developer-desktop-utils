// MCP (Model Context Protocol) bridge: a loopback HTTP server that lets the
// standalone MCP stdio server (src/bin/devtool-mcp-server.rs, launched by an
// MCP client, not by this app) reach tools running in the webview.
//
//   - `GET /tools` lists every currently registered tool. Tools are not
//     compiled in: each frontend bridge registers its own definitions with
//     `mcp_register_tools`, keyed by plugin id so re-registering replaces.
//   - `POST /call` emits an `mcp:call` event; the bridge that owns the tool
//     answers through `mcp_respond`, using the same code path as the UI.
//
// Bound to 127.0.0.1 on an OS-assigned port. `/call` and `/tools` need the
// random bearer token that is written with the port to
// `<app_data_dir>/mcp-bridge.json` for the sidecar to read; `/health` does not.
//
// Every tool answers while the app is open, whatever is on screen: the
// built-in bridges are mounted at the app root and installed plugins through
// McpPluginHost.tsx. What a client may do is decided by the user's policy
// (mcp_policy.rs), checked here before a call reaches the webview, and every
// call is kept in a short in-memory activity list for Settings → MCP.

use std::collections::{BTreeMap, VecDeque};
use std::collections::HashMap;
use std::io::Error as IoError;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use axum::extract::rejection::JsonRejection;
use axum::extract::{DefaultBodyLimit, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Json};
use axum::routing::{get, post};
use axum::Router;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::oneshot;
use uuid::Uuid;

use crate::mcp_policy::{self, Policy};

// Must stay below `CALL_TIMEOUT` in bin/devtool-mcp-server.rs, so the client
// sees this error instead of its own timeout. Long because a call can be a
// slow request or a whole collection run; a tool nobody answers for is
// refused at once and does not wait for this.
const CALL_TIMEOUT: Duration = Duration::from_secs(120);

/// How long after the bridge starts a call still waits for its tool to
/// register. A client that calls while the app is opening would otherwise be
/// told that the tool does not exist.
const STARTUP_GRACE: Duration = Duration::from_secs(15);

/// Calls kept for Settings → MCP → Recent activity.
const MAX_ACTIVITY: usize = 100;

// Tool arguments can carry whole documents (json_format, hash_compute on a
// file's text); axum's 2 MB default rejected those with a bare 413.
const MAX_CALL_BODY_BYTES: usize = 64 * 1024 * 1024;

#[derive(Clone, Default)]
pub struct McpBridgeState {
    inner: Arc<Mutex<Inner>>,
}

#[derive(Default)]
struct Inner {
    token: String,
    started: Option<Instant>,
    pending: HashMap<String, oneshot::Sender<CallOutcome>>,
    /// By the registering plugin's id, in a stable order for `GET /tools`.
    tools: BTreeMap<String, Registration>,
    /// `None` until the webview has passed on the user's choices; nothing is
    /// listed or run before that.
    policy: Option<Policy>,
    activity: VecDeque<Activity>,
}

/// A plugin's tools. A plugin can be mounted twice for a moment, while its
/// screen takes over from the background or gives back to it, so mounts are
/// counted: the tools go away with the last one, whatever order the two
/// commands arrive in.
#[derive(Default)]
struct Registration {
    mounts: i32,
    tools: Vec<ToolDef>,
}

impl Inner {
    fn register(&mut self, plugin_id: String, tools: Vec<ToolDef>) {
        let entry = self.tools.entry(plugin_id.clone()).or_default();
        entry.mounts += 1;
        entry.tools = tools;
        if entry.mounts == 0 {
            self.tools.remove(&plugin_id);
        }
    }

    fn unregister(&mut self, plugin_id: &str) {
        let entry = self.tools.entry(plugin_id.to_string()).or_default();
        entry.mounts -= 1;
        if entry.mounts == 0 {
            self.tools.remove(plugin_id);
        }
    }

    /// Everything the webview told this bridge, gone with its window.
    fn forget_window(&mut self) {
        self.tools.clear();
        self.policy = None;
        // Dropping the senders ends the calls that were waiting.
        self.pending.clear();
    }

    fn find(&self, tool: &str) -> Option<(&str, &ToolDef)> {
        self.tools
            .iter()
            .filter(|(_, r)| r.mounts > 0)
            .find_map(|(id, r)| r.tools.iter().find(|t| t.name == tool).map(|t| (id.as_str(), t)))
    }

    /// What `GET /tools` returns: the tools the user lets clients use.
    fn listed(&self) -> Vec<ToolDef> {
        let Some(policy) = &self.policy else { return Vec::new() };
        self.tools
            .iter()
            .filter(|(_, r)| r.mounts > 0)
            .flat_map(|(id, r)| r.tools.iter().map(move |t| (id, t)))
            .filter_map(|(id, t)| {
                let annotations = mcp_policy::annotations(&t.name, t.annotations.as_ref());
                policy.check(id, &t.name, &annotations).ok()?;
                Some(ToolDef { annotations: Some(annotations), ..t.clone() })
            })
            .collect()
    }

    fn admit(&self, tool: &str) -> Admission {
        let (Some(policy), Some((id, def))) = (&self.policy, self.find(tool)) else {
            return Admission::Unknown;
        };
        match policy.check(id, tool, &mcp_policy::annotations(tool, def.annotations.as_ref())) {
            Ok(()) => Admission::Allowed,
            Err(reason) => Admission::Refused(reason),
        }
    }

    fn record(&mut self, entry: Activity) {
        self.activity.push_front(entry);
        self.activity.truncate(MAX_ACTIVITY);
    }
}

#[derive(Debug, PartialEq)]
enum Admission {
    Allowed,
    /// No mounted plugin has this tool (yet).
    Unknown,
    Refused(String),
}

/// One MCP call as Settings shows it. Arguments and results stay out: they
/// can hold credentials.
#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    /// Unix time in milliseconds.
    at: u64,
    client: String,
    tool: String,
    outcome: Outcome,
    ms: u64,
}

#[derive(Debug, Serialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Outcome {
    Ok,
    Error,
    /// Stopped by the user's settings.
    Refused,
}

/// One tool's catalogue entry (name, description, JSON Schema), in the shape
/// `devtool-mcp-server.rs`'s `fetch_registered_tools()` expects. Calls go
/// through `POST /call`, not through this struct.
#[derive(Debug, Deserialize, Serialize, Clone)]
pub struct ToolDef {
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "empty_schema", rename = "inputSchema")]
    pub input_schema: serde_json::Value,
    /// MCP tool annotations (`readOnlyHint`, `destructiveHint`, `title`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub annotations: Option<serde_json::Value>,
}

fn empty_schema() -> serde_json::Value {
    serde_json::json!({ "type": "object", "properties": {} })
}

struct CallOutcome {
    result: Option<serde_json::Value>,
    error: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
struct McpCallEvent {
    id: String,
    tool: String,
    args: serde_json::Value,
}

#[derive(Debug, Deserialize)]
struct CallRequest {
    tool: String,
    #[serde(default)]
    args: serde_json::Value,
}

#[derive(Debug, Serialize)]
struct DiscoveryFile {
    port: u16,
    token: String,
}

/// Constant-time comparison for the bearer token, so response time does not
/// reveal how many leading bytes matched.
fn constant_time_eq(a: &str, b: &str) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn check_auth(state: &McpBridgeState, headers: &HeaderMap) -> bool {
    let expected = state.inner.lock().unwrap().token.clone();
    let got = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .unwrap_or("");
    !expected.is_empty() && constant_time_eq(got, &expected)
}

async fn health() -> impl IntoResponse {
    Json(serde_json::json!({ "status": "ok" }))
}

async fn call(
    State((app, state)): State<(AppHandle, McpBridgeState)>,
    headers: HeaderMap,
    body: Result<Json<CallRequest>, JsonRejection>,
) -> impl IntoResponse {
    if !check_auth(&state, &headers) {
        return (StatusCode::UNAUTHORIZED, Json(serde_json::json!({ "error": "unauthorized" }))).into_response();
    }
    // Answer in JSON whatever went wrong reading the body (too large, not
    // JSON): the MCP server shows the `error` field to the client.
    let Json(body) = match body {
        Ok(body) => body,
        Err(rejection) => {
            return (rejection.status(), Json(serde_json::json!({ "error": format!("Invalid call: {}", rejection.body_text()) })))
                .into_response();
        }
    };

    let client = client_name(&headers);
    let began = Instant::now();
    let tool = body.tool.clone();
    let (outcome, status, answer) = run(&app, &state, body).await;
    state.inner.lock().unwrap().record(Activity {
        at: SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64),
        client,
        tool,
        outcome,
        ms: began.elapsed().as_millis() as u64,
    });
    let _ = app.emit("mcp:activity", ());
    (status, Json(answer)).into_response()
}

/// The name the MCP server got from its client ("claude-code"), for the
/// activity list only. It is whatever the client says it is.
fn client_name(headers: &HeaderMap) -> String {
    let given = headers.get("x-devtool-client").and_then(|v| v.to_str().ok()).unwrap_or("");
    let name: String = given.chars().filter(|c| !c.is_control()).take(60).collect();
    if name.trim().is_empty() { "MCP client".into() } else { name.trim().into() }
}

fn failed(status: StatusCode, error: impl Into<String>) -> (Outcome, StatusCode, serde_json::Value) {
    (Outcome::Error, status, serde_json::json!({ "error": error.into() }))
}

async fn run(app: &AppHandle, state: &McpBridgeState, body: CallRequest) -> (Outcome, StatusCode, serde_json::Value) {
    let id = Uuid::new_v4().to_string();
    let rx = loop {
        let starting = {
            let mut inner = state.inner.lock().unwrap();
            match inner.admit(&body.tool) {
                Admission::Allowed => {
                    let (tx, rx) = oneshot::channel();
                    inner.pending.insert(id.clone(), tx);
                    break rx;
                }
                Admission::Refused(reason) => {
                    return (Outcome::Refused, StatusCode::FORBIDDEN, serde_json::json!({ "error": reason }));
                }
                Admission::Unknown => inner.started.is_some_and(|t| t.elapsed() < STARTUP_GRACE),
            }
        };
        if app.get_webview_window(crate::MAIN_WINDOW).is_none() {
            return failed(
                StatusCode::SERVICE_UNAVAILABLE,
                "DevTool is running but its window was closed. Ask the user to open DevTool again.",
            );
        }
        if !starting {
            return failed(
                StatusCode::NOT_FOUND,
                format!(
                    "No DevTool tool named \"{}\" is available. List the tools again: its plugin may have been removed, hidden, or turned off for AI clients by the user in DevTool → Settings → MCP. devtool_mcp_status shows which plugins need an update to answer while they are not open.",
                    body.tool
                ),
            );
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    };

    let event = McpCallEvent { id: id.clone(), tool: body.tool, args: body.args };
    if app.emit("mcp:call", event).is_err() {
        state.inner.lock().unwrap().pending.remove(&id);
        return failed(StatusCode::SERVICE_UNAVAILABLE, "DevTool's window isn't available");
    }

    match tokio::time::timeout(CALL_TIMEOUT, rx).await {
        Ok(Ok(CallOutcome { error: Some(error), .. })) => failed(StatusCode::BAD_REQUEST, error),
        Ok(Ok(CallOutcome { result, .. })) => (Outcome::Ok, StatusCode::OK, serde_json::json!({ "result": result })),
        Ok(Err(_)) => failed(StatusCode::INTERNAL_SERVER_ERROR, "DevTool's window closed before the call finished."),
        Err(_) => {
            state.inner.lock().unwrap().pending.remove(&id);
            failed(
                StatusCode::GATEWAY_TIMEOUT,
                format!("DevTool did not finish this call within {} seconds. It may still be running, or DevTool is asking the user something first, such as whether a plugin may run.", CALL_TIMEOUT.as_secs()),
            )
        }
    }
}

async fn list_tools_http(State((_app, state)): State<(AppHandle, McpBridgeState)>, headers: HeaderMap) -> impl IntoResponse {
    if !check_auth(&state, &headers) {
        return (StatusCode::UNAUTHORIZED, Json(serde_json::json!({ "error": "unauthorized" }))).into_response();
    }
    let tools = state.inner.lock().unwrap().listed();
    (StatusCode::OK, Json(tools)).into_response()
}

/// Passes on what the user chose in Settings → MCP.
#[tauri::command]
pub fn mcp_set_policy(state: tauri::State<'_, McpBridgeState>, policy: Policy) {
    state.inner.lock().unwrap().policy = Some(policy);
}

/// The latest calls, newest first.
#[tauri::command]
pub fn mcp_activity(state: tauri::State<'_, McpBridgeState>) -> Vec<Activity> {
    state.inner.lock().unwrap().activity.iter().cloned().collect()
}

/// Called when the main window is destroyed: nothing can answer any more, and
/// a reopened window registers everything again.
pub fn forget_window(app: &AppHandle) {
    if let Some(state) = app.try_state::<McpBridgeState>() {
        state.inner.lock().unwrap().forget_window();
    }
}

/// Registers a plugin's tools, replacing any list it registered before. Each
/// call is matched by one `mcp_unregister_tools` when that mount goes away.
#[tauri::command]
pub fn mcp_register_tools(state: tauri::State<'_, McpBridgeState>, plugin_id: String, tools: Vec<ToolDef>) {
    state.inner.lock().unwrap().register(plugin_id, tools);
}

/// Ends one mount of a plugin's bridge; the tools go with the last one.
#[tauri::command]
pub fn mcp_unregister_tools(state: tauri::State<'_, McpBridgeState>, plugin_id: String) {
    state.inner.lock().unwrap().unregister(&plugin_id);
}

// Completes a pending `/call` with the frontend's result or error.
#[tauri::command]
pub fn mcp_respond(
    state: tauri::State<'_, McpBridgeState>,
    id: String,
    result: Option<serde_json::Value>,
    error: Option<String>,
) {
    if let Some(tx) = state.inner.lock().unwrap().pending.remove(&id) {
        let _ = tx.send(CallOutcome { result, error });
    }
}

/// Absolute path that MCP clients should start: the `devtool-mcp-server`
/// bundled next to the app executable (`bundle.externalBin`), or, for a Linux
/// AppImage, a copy with a path that stays the same from launch to launch.
/// Fails in dev builds, where the sidecar is not bundled; use `cargo run
/// --bin devtool-mcp-server` (see .mcp.json).
pub fn server_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let dir = exe.parent().ok_or("Could not resolve the app's install directory")?;
    let name = if cfg!(windows) { "devtool-mcp-server.exe" } else { "devtool-mcp-server" };
    let path = dir.join(name);
    if !path.exists() {
        return Err(
            "No bundled MCP server found next to this app: this is likely a dev build (`tauri dev`). \
             Run it via `cargo run --bin devtool-mcp-server` instead while developing \
             (see the checked-in .mcp.json, which does exactly that)."
                .to_string(),
        );
    }
    #[cfg(target_os = "linux")]
    if std::env::var_os("APPIMAGE").is_some() {
        let data = app.path().app_data_dir().map_err(|e| e.to_string())?;
        return crate::mcp_copy::refresh(&path, &data.join("mcp"))
            .map_err(|e| format!("Could not copy the MCP server out of the AppImage: {e}"));
    }
    let _ = app;
    Ok(path)
}

#[tauri::command]
pub fn mcp_sidecar_path(app: AppHandle) -> Result<String, String> {
    server_path(&app).map(|p| p.to_string_lossy().into_owned())
}

fn write_discovery_file(app: &AppHandle, port: u16, token: &str) -> std::io::Result<()> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| IoError::other(e.to_string()))?;
    std::fs::create_dir_all(&dir)?;
    let path = dir.join("mcp-bridge.json");
    let json = serde_json::to_string_pretty(&DiscoveryFile { port, token: token.to_string() })?;
    crate::private_file::write(&path, json)
}

// Starts the bridge and writes its discovery file. Called once from
// main.rs's `.setup()`.
pub fn start(app: &AppHandle) {
    let token = Uuid::new_v4().simple().to_string();
    let state = McpBridgeState::default();
    {
        let mut inner = state.inner.lock().unwrap();
        inner.token = token.clone();
        inner.started = Some(Instant::now());
    }
    app.manage(state.clone());

    // After an update, clients set up from an AppImage get the new server too.
    #[cfg(target_os = "linux")]
    if std::env::var_os("APPIMAGE").is_some() {
        if let Err(e) = server_path(app) {
            eprintln!("mcp bridge: {e}");
        }
    }

    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 0);
        let listener = match tokio::net::TcpListener::bind(addr).await {
            Ok(l) => l,
            Err(e) => {
                eprintln!("mcp bridge: failed to bind loopback port: {e}");
                return;
            }
        };
        let port = match listener.local_addr() {
            Ok(a) => a.port(),
            Err(e) => {
                eprintln!("mcp bridge: failed to read bound port: {e}");
                return;
            }
        };

        if let Err(e) = write_discovery_file(&app_handle, port, &token) {
            eprintln!("mcp bridge: failed to write discovery file: {e}");
        }

        let router = Router::new()
            .route("/health", get(health))
            .route("/call", post(call).layer(DefaultBodyLimit::max(MAX_CALL_BODY_BYTES)))
            .route("/tools", get(list_tools_http))
            .with_state((app_handle.clone(), state));

        let _ = axum::serve(listener, router).await;
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    use crate::mcp_policy::Access;

    fn def(name: &str) -> ToolDef {
        ToolDef { name: name.into(), description: String::new(), input_schema: empty_schema(), annotations: None }
    }

    fn policy(enabled: bool, access: &[(&str, Access)]) -> Policy {
        Policy { enabled, access: access.iter().map(|(id, a)| (id.to_string(), *a)).collect() }
    }

    fn names(inner: &Inner) -> Vec<String> {
        inner.listed().into_iter().map(|t| t.name).collect()
    }

    #[test]
    fn nothing_is_listed_or_run_before_the_users_choices_arrive() {
        let mut inner = Inner::default();
        inner.register("json".into(), vec![def("json_format")]);
        assert!(names(&inner).is_empty());
        assert_eq!(inner.admit("json_format"), Admission::Unknown);
        inner.policy = Some(policy(true, &[]));
        assert_eq!(names(&inner), ["json_format"]);
        assert_eq!(inner.admit("json_format"), Admission::Allowed);
        assert_eq!(inner.admit("no_such_tool"), Admission::Unknown);
    }

    #[test]
    fn the_list_and_the_calls_follow_the_same_access() {
        let mut inner = Inner::default();
        inner.register("redis-client".into(), vec![def("redis_list_connections"), def("redis_delete_connection")]);
        inner.register(mcp_policy::PLATFORM_ID.into(), vec![def("devtool_mcp_status")]);
        inner.policy = Some(policy(true, &[("redis-client", Access::Read)]));
        assert_eq!(names(&inner), ["devtool_mcp_status", "redis_list_connections"]);
        assert!(matches!(inner.admit("redis_delete_connection"), Admission::Refused(_)));
        inner.policy = Some(policy(false, &[]));
        assert_eq!(names(&inner), ["devtool_mcp_status"]);
        assert!(matches!(inner.admit("redis_list_connections"), Admission::Refused(_)));
    }

    #[test]
    fn listed_tools_always_carry_the_hints_clients_ask_by() {
        let mut inner = Inner::default();
        inner.policy = Some(policy(true, &[]));
        inner.register("c".into(), vec![def("container_list"), def("container_remove")]);
        let hints: Vec<_> = inner.listed().into_iter().map(|t| t.annotations.unwrap()["readOnlyHint"].clone()).collect();
        assert_eq!(hints, [true, false]);
    }

    #[test]
    fn a_plugins_tools_survive_the_hand_over_between_two_mounts() {
        // Its screen opens before, or after, the background one is gone.
        for order in [["+", "-"], ["-", "+"]] {
            let mut inner = Inner::default();
            inner.policy = Some(policy(true, &[]));
            inner.register("p".into(), vec![def("p_list")]);
            for step in order {
                if step == "+" { inner.register("p".into(), vec![def("p_list")]) } else { inner.unregister("p") }
            }
            assert_eq!(names(&inner), ["p_list"], "{order:?}");
            inner.unregister("p");
            assert!(names(&inner).is_empty());
        }
    }

    #[test]
    fn an_unregister_that_overtakes_its_register_leaves_nothing_behind() {
        let mut inner = Inner::default();
        inner.policy = Some(policy(true, &[]));
        inner.unregister("p");
        assert_eq!(inner.admit("p_list"), Admission::Unknown);
        inner.register("p".into(), vec![def("p_list")]);
        assert!(names(&inner).is_empty());
    }

    #[test]
    fn a_closed_window_takes_its_tools_and_waiting_calls_with_it() {
        let mut inner = Inner::default();
        inner.policy = Some(policy(true, &[]));
        inner.register("p".into(), vec![def("p_list")]);
        let (tx, mut rx) = oneshot::channel();
        inner.pending.insert("1".into(), tx);
        inner.forget_window();
        assert_eq!(inner.admit("p_list"), Admission::Unknown);
        assert!(matches!(rx.try_recv(), Err(oneshot::error::TryRecvError::Closed)));
    }

    #[test]
    fn activity_keeps_the_latest_calls_only() {
        let mut inner = Inner::default();
        for i in 0..MAX_ACTIVITY as u64 + 5 {
            inner.record(Activity { at: i, client: "c".into(), tool: "t".into(), outcome: Outcome::Ok, ms: 1 });
        }
        assert_eq!(inner.activity.len(), MAX_ACTIVITY);
        assert_eq!(inner.activity[0].at, MAX_ACTIVITY as u64 + 4);
    }

    #[test]
    fn the_client_name_is_shortened_and_never_empty() {
        let mut headers = HeaderMap::new();
        assert_eq!(client_name(&headers), "MCP client");
        headers.insert("x-devtool-client", "claude-code 2.1".parse().unwrap());
        assert_eq!(client_name(&headers), "claude-code 2.1");
        headers.insert("x-devtool-client", "x".repeat(500).parse().unwrap());
        assert_eq!(client_name(&headers).len(), 60);
    }

    #[test]
    fn constant_time_eq_matches_plain_equality() {
        assert!(constant_time_eq("abc", "abc"));
        assert!(constant_time_eq("", ""));
        assert!(!constant_time_eq("abc", "abd"));
        assert!(!constant_time_eq("abc", "ab"));
        assert!(!constant_time_eq("abc", "abcd"));
    }
}
