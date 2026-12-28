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
// (mcp_policy.rs) and its arguments are held against the tool's schema
// (mcp_args.rs), both here, before a call reaches the webview. Every call is
// kept in a short in-memory activity list for Settings → MCP.
//
// A call can report progress (`mcp_progress`). A client that asks for
// `application/x-ndjson` gets it as it comes, one JSON object a line, the last
// of which is the answer. When the client goes away or the call takes too
// long, `mcp:cancel` tells the webview to stop.

use std::collections::{BTreeMap, HashMap, VecDeque};
use std::io::Error as IoError;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use axum::body::Body;
use axum::extract::rejection::JsonRejection;
use axum::extract::{DefaultBodyLimit, Request, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Json, Response};
use axum::routing::{get, post};
use axum::Router;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{mpsc, oneshot};
use tokio::time::Instant as TokioInstant;
use uuid::Uuid;

use crate::mcp_args;
use crate::mcp_policy::{self, Policy};

// Must stay below `CALL_TIMEOUT` in bin/devtool-mcp-server.rs, so the client
// sees this error instead of its own timeout. Long because a call can be a
// slow request or a whole collection run; a tool nobody answers for is
// refused at once and does not wait for this. Counted from the last progress.
const CALL_TIMEOUT: Duration = Duration::from_secs(120);

/// However much progress a call reports.
const LONGEST_CALL: Duration = Duration::from_secs(30 * 60);

/// A model that got stuck repeats itself quickly; people and agents at work
/// stay far below this.
const MAX_CALLS_PER_MINUTE: usize = 600;
const MAX_CALLS_AT_ONCE: usize = 64;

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
    pending: HashMap<String, Pending>,
    /// When the calls of the last minute began.
    recent: VecDeque<Instant>,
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
                Some(ToolDef { annotations: Some(annotations), input_schema: closed(&t.input_schema), ..t.clone() })
            })
            .collect()
    }

    fn admit(&self, tool: &str) -> Admission {
        let (Some(policy), Some((id, def))) = (&self.policy, self.find(tool)) else {
            return Admission::Unknown;
        };
        match policy.check(id, tool, &mcp_policy::annotations(tool, def.annotations.as_ref())) {
            Ok(()) => Admission::Allowed { input: def.input_schema.clone(), structured: def.output_schema.is_some() },
            Err(reason) => Admission::Refused(reason),
        }
    }

    /// Counts a call, or says why it has to wait.
    fn throttle(&mut self, now: Instant) -> Result<(), String> {
        while self.recent.front().is_some_and(|t| now.duration_since(*t) >= Duration::from_secs(60)) {
            self.recent.pop_front();
        }
        if self.pending.len() >= MAX_CALLS_AT_ONCE {
            return Err(format!("Nothing was run: {MAX_CALLS_AT_ONCE} calls are already running in DevTool. Wait for some of them to finish."));
        }
        if self.recent.len() >= MAX_CALLS_PER_MINUTE {
            return Err(format!("Nothing was run: DevTool takes at most {MAX_CALLS_PER_MINUTE} calls a minute. Wait a moment, and check that you are not repeating the same call."));
        }
        self.recent.push_back(now);
        Ok(())
    }

    fn record(&mut self, entry: Activity) {
        self.activity.push_front(entry);
        self.activity.truncate(MAX_ACTIVITY);
    }
}

#[derive(Debug, PartialEq)]
enum Admission {
    Allowed {
        input: serde_json::Value,
        /// The tool says what its results look like.
        structured: bool,
    },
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
    /// The client gave up on it.
    Cancelled,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// For results that always have the same shape, which clients then get as
    /// `structuredContent` too.
    #[serde(default, skip_serializing_if = "Option::is_none", rename = "outputSchema")]
    pub output_schema: Option<serde_json::Value>,
}

/// The schema as clients see it: a tool takes the arguments it names and no
/// others, which is what `mcp_args::check` holds a call to.
fn closed(schema: &serde_json::Value) -> serde_json::Value {
    let mut schema = schema.clone();
    if let Some(object) = schema.as_object_mut() {
        if object.get("type").and_then(|t| t.as_str()) == Some("object") && !object.contains_key("additionalProperties") {
            object.insert("additionalProperties".into(), false.into());
        }
    }
    schema
}

fn empty_schema() -> serde_json::Value {
    serde_json::json!({ "type": "object", "properties": {} })
}

/// A call the webview is working on.
struct Pending {
    answer: oneshot::Sender<CallOutcome>,
    progress: mpsc::UnboundedSender<Progress>,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
struct Progress {
    progress: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    total: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

struct CallOutcome {
    result: Option<serde_json::Value>,
    error: Option<String>,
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

/// The parts of the app that a call needs, so that a test can stand in for it.
trait Host: Clone + Send + Sync + 'static {
    /// False when there is no window to hear it.
    fn send(&self, event: &str, payload: serde_json::Value) -> bool;
    fn window_open(&self) -> bool;
}

impl Host for AppHandle {
    fn send(&self, event: &str, payload: serde_json::Value) -> bool {
        self.emit(event, payload).is_ok()
    }
    fn window_open(&self) -> bool {
        self.get_webview_window(crate::MAIN_WINDOW).is_some()
    }
}

type Shared<H> = State<(H, McpBridgeState)>;

async fn health() -> impl IntoResponse {
    Json(serde_json::json!({ "status": "ok" }))
}

/// Turns web pages away. A page in the user's browser can send requests to
/// this port, also under a name of its own that it points at 127.0.0.1. It has
/// no token, but there is no reason to talk to it at all: DevTool's MCP server
/// sends no `Origin` and always calls this address by its number.
async fn not_from_a_page(request: Request, next: Next) -> Response {
    let headers = request.headers();
    let host = headers.get(header::HOST).and_then(|h| h.to_str().ok()).unwrap_or("");
    let name = host.rsplit_once(':').map_or(host, |(name, _)| name);
    if headers.contains_key(header::ORIGIN) || !["127.0.0.1", "localhost"].contains(&name) {
        return (StatusCode::FORBIDDEN, Json(serde_json::json!({ "error": "not for web pages" }))).into_response();
    }
    next.run(request).await
}

async fn call<H: Host>(State((host, state)): Shared<H>, headers: HeaderMap, body: Result<Json<CallRequest>, JsonRejection>) -> Response {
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

    let live = headers.get(header::ACCEPT).and_then(|v| v.to_str().ok()).is_some_and(|v| v.contains(NDJSON));
    let call = Call { client: client_name(&headers), tool: body.tool.clone(), began: Instant::now(), id: Uuid::new_v4().to_string(), host, state, over: false };
    let (progress, reported) = mpsc::unbounded_channel();
    if !live {
        let (_, status, answer) = call.run(body.args, progress).await;
        return (status, Json(answer)).into_response();
    }
    // The stream owns the call: when the client closes the connection the
    // stream is dropped, and the call with it.
    let running = Some(Box::pin(call.run(body.args, progress)));
    let lines = futures_util::stream::unfold((running, reported, None), |(mut running, mut reported, mut answer)| async move {
        if let Some(run) = &mut running {
            tokio::select! {
                biased;
                Some(progress) = reported.recv() => return Some((line(&serde_json::json!({ "progress": progress })), (running, reported, answer))),
                (_, status, mut last) = run => {
                    last["status"] = status.as_u16().into();
                    answer = Some(last);
                }
            }
            running = None;
        }
        // What was reported just before the end comes before the answer.
        if let Ok(progress) = reported.try_recv() {
            return Some((line(&serde_json::json!({ "progress": progress })), (running, reported, answer)));
        }
        answer.take().map(|last| (line(&last), (running, reported, answer)))
    });
    ([(header::CONTENT_TYPE, NDJSON)], Body::from_stream(lines)).into_response()
}

const NDJSON: &str = "application/x-ndjson";

fn line(value: &serde_json::Value) -> Result<String, std::convert::Infallible> {
    Ok(format!("{value}\n"))
}

/// One call from beginning to end. Dropped before that, because the client
/// went away, it tells the webview to stop.
struct Call<H: Host> {
    host: H,
    state: McpBridgeState,
    id: String,
    client: String,
    tool: String,
    began: Instant,
    over: bool,
}

type Answer = (Outcome, StatusCode, serde_json::Value);

impl<H: Host> Call<H> {
    async fn run(mut self, args: serde_json::Value, progress: mpsc::UnboundedSender<Progress>) -> Answer {
        let answer = self.answer(args, progress).await;
        self.finish(answer.0);
        answer
    }

    fn finish(&mut self, outcome: Outcome) {
        self.over = true;
        self.state.inner.lock().unwrap().record(Activity {
            at: SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64),
            client: std::mem::take(&mut self.client),
            tool: std::mem::take(&mut self.tool),
            outcome,
            ms: self.began.elapsed().as_millis() as u64,
        });
        self.host.send("mcp:activity", serde_json::Value::Null);
    }

    /// The webview stops what it is doing for this call, if it can.
    fn stop(&self) {
        // Outside the lock: sending can run code that needs it.
        let waiting = self.state.inner.lock().unwrap().pending.remove(&self.id).is_some();
        if waiting {
            self.host.send("mcp:cancel", serde_json::json!({ "id": self.id }));
        }
    }

    async fn answer(&mut self, args: serde_json::Value, progress: mpsc::UnboundedSender<Progress>) -> Answer {
        if let Err(reason) = self.state.inner.lock().unwrap().throttle(self.began) {
            return failed(StatusCode::TOO_MANY_REQUESTS, reason);
        }
        let (input, structured) = loop {
            let starting = {
                let inner = self.state.inner.lock().unwrap();
                match inner.admit(&self.tool) {
                    Admission::Allowed { input, structured } => break (input, structured),
                    Admission::Refused(reason) => {
                        return (Outcome::Refused, StatusCode::FORBIDDEN, serde_json::json!({ "error": reason }));
                    }
                    Admission::Unknown => inner.started.is_some_and(|t| t.elapsed() < STARTUP_GRACE),
                }
            };
            if !self.host.window_open() {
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
                        self.tool
                    ),
                );
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        };
        let args = match mcp_args::check(&input, args) {
            Ok(args) => args,
            Err(problem) => return failed(StatusCode::BAD_REQUEST, problem),
        };

        let (answer, mut answered) = oneshot::channel();
        let (report, mut reports) = mpsc::unbounded_channel();
        self.state.inner.lock().unwrap().pending.insert(self.id.clone(), Pending { answer, progress: report });
        if !self.host.send("mcp:call", serde_json::json!({ "id": self.id, "tool": self.tool, "args": args })) {
            self.state.inner.lock().unwrap().pending.remove(&self.id);
            return failed(StatusCode::SERVICE_UNAVAILABLE, "DevTool's window isn't available");
        }

        let last = TokioInstant::now() + LONGEST_CALL;
        let mut until = TokioInstant::now() + CALL_TIMEOUT;
        loop {
            tokio::select! {
                biased;
                Some(report) = reports.recv() => {
                    until = (TokioInstant::now() + CALL_TIMEOUT).min(last);
                    // Nobody listens unless the client asked for a live answer.
                    let _ = progress.send(report);
                }
                outcome = &mut answered => return match outcome {
                    Ok(CallOutcome { error: Some(error), .. }) => failed(StatusCode::BAD_REQUEST, error),
                    Ok(CallOutcome { result, .. }) => {
                        let mut answer = serde_json::json!({ "result": result });
                        // MCP before 2026-07-28 knows objects only.
                        if structured && answer["result"].is_object() {
                            answer["structured"] = true.into();
                        }
                        (Outcome::Ok, StatusCode::OK, answer)
                    }
                    Err(_) => failed(StatusCode::INTERNAL_SERVER_ERROR, "DevTool's window closed before the call finished."),
                },
                () = tokio::time::sleep_until(until) => {
                    self.stop();
                    return failed(
                        StatusCode::GATEWAY_TIMEOUT,
                        format!("DevTool did not finish this call within {} seconds and stopped waiting for it. What it had begun may still have happened. If DevTool is asking the user something, such as whether a plugin may run, they have to answer that first.", CALL_TIMEOUT.as_secs()),
                    );
                }
            }
        }
    }
}

impl<H: Host> Drop for Call<H> {
    fn drop(&mut self) {
        if !self.over {
            self.stop();
            self.finish(Outcome::Cancelled);
        }
    }
}

/// The name the MCP server got from its client ("claude-code"), for the
/// activity list only. It is whatever the client says it is.
fn client_name(headers: &HeaderMap) -> String {
    let given = headers.get("x-devtool-client").and_then(|v| v.to_str().ok()).unwrap_or("");
    let name: String = given.chars().filter(|c| !c.is_control()).take(60).collect();
    if name.trim().is_empty() { "MCP client".into() } else { name.trim().into() }
}

fn failed(status: StatusCode, error: impl Into<String>) -> Answer {
    (Outcome::Error, status, serde_json::json!({ "error": error.into() }))
}

async fn list_tools_http<H: Host>(State((_, state)): Shared<H>, headers: HeaderMap) -> Response {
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
    state.answer(&id, CallOutcome { result, error });
}

/// How far a call has come, from the bridge that works on it. Keeps a long
/// call from being given up on, and clients can show it.
#[tauri::command]
pub fn mcp_progress(state: tauri::State<'_, McpBridgeState>, id: String, progress: f64, total: Option<f64>, message: Option<String>) {
    state.report(&id, Progress { progress, total, message });
}

impl McpBridgeState {
    fn answer(&self, id: &str, outcome: CallOutcome) {
        if let Some(call) = self.inner.lock().unwrap().pending.remove(id) {
            let _ = call.answer.send(outcome);
        }
    }

    fn report(&self, id: &str, progress: Progress) {
        if let Some(call) = self.inner.lock().unwrap().pending.get(id) {
            let _ = call.progress.send(progress);
        }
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

        let _ = axum::serve(listener, router(app_handle.clone(), state)).await;
    });
}

fn router<H: Host>(host: H, state: McpBridgeState) -> Router {
    Router::new()
        .route("/health", get(health))
        .route("/call", post(call::<H>).layer(DefaultBodyLimit::max(MAX_CALL_BODY_BYTES)))
        .route("/tools", get(list_tools_http::<H>))
        .layer(middleware::from_fn(not_from_a_page))
        .with_state((host, state))
}

#[cfg(test)]
mod tests {
    use super::*;

    use crate::mcp_policy::Access;

    fn def(name: &str) -> ToolDef {
        ToolDef { name: name.into(), description: String::new(), input_schema: empty_schema(), annotations: None, title: None, output_schema: None }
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
        assert!(matches!(inner.admit("json_format"), Admission::Allowed { .. }));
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
        let (answer, mut rx) = oneshot::channel();
        inner.pending.insert("1".into(), Pending { answer, progress: mpsc::unbounded_channel().0 });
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

    #[test]
    fn calls_are_counted_by_the_minute_and_by_how_many_run_at_once() {
        let mut inner = Inner::default();
        let now = Instant::now();
        for _ in 0..MAX_CALLS_PER_MINUTE {
            inner.throttle(now).unwrap();
        }
        assert!(inner.throttle(now + Duration::from_secs(59)).unwrap_err().contains("calls a minute"));
        inner.throttle(now + Duration::from_secs(60)).unwrap();
        for i in 0..MAX_CALLS_AT_ONCE {
            inner.pending.insert(i.to_string(), Pending { answer: oneshot::channel().0, progress: mpsc::unbounded_channel().0 });
        }
        assert!(inner.throttle(now + Duration::from_secs(120)).unwrap_err().contains("already running"));
    }

    #[test]
    fn listed_schemas_say_that_no_other_arguments_are_taken() {
        let object = serde_json::json!({ "type": "object", "properties": { "a": {} } });
        assert_eq!(closed(&object)["additionalProperties"], false);
        let open = serde_json::json!({ "type": "object", "additionalProperties": true });
        assert_eq!(closed(&open), open);
        assert_eq!(closed(&serde_json::json!({})), serde_json::json!({}));
    }

    // ── over HTTP, as devtool-mcp-server calls it ──

    /// A window that answers by the tool's name and remembers what it heard.
    #[derive(Clone)]
    struct FakeApp {
        state: McpBridgeState,
        heard: Arc<Mutex<Vec<(String, serde_json::Value)>>>,
    }

    impl Host for FakeApp {
        fn send(&self, event: &str, payload: serde_json::Value) -> bool {
            self.heard.lock().unwrap().push((event.into(), payload.clone()));
            if event == "mcp:call" {
                let id = payload["id"].as_str().unwrap().to_string();
                let state = self.state.clone();
                let done = |result| CallOutcome { result: Some(result), error: None };
                match payload["tool"].as_str().unwrap() {
                    "t_echo" => drop(tokio::spawn(async move { state.answer(&id, done(payload["args"].clone())) })),
                    "t_slow" => drop(tokio::spawn(async move {
                        for step in 1..=3 {
                            state.report(&id, Progress { progress: f64::from(step), total: Some(3.0), message: Some(format!("step {step}")) });
                        }
                        state.answer(&id, done(serde_json::json!({ "steps": 3 })));
                    })),
                    // Never answers.
                    _ => {}
                }
            }
            true
        }
        fn window_open(&self) -> bool {
            true
        }
    }

    async fn serve() -> (FakeApp, u16) {
        let state = McpBridgeState::default();
        {
            let mut inner = state.inner.lock().unwrap();
            inner.token = "secret".into();
            inner.policy = Some(policy(true, &[]));
            let mut echo = def("t_echo");
            echo.input_schema = serde_json::json!({ "type": "object", "properties": { "n": { "type": "integer" } } });
            let mut slow = def("t_slow");
            slow.output_schema = Some(serde_json::json!({ "type": "object" }));
            inner.register("t".into(), vec![echo, slow, def("t_stuck")]);
        }
        let app = FakeApp { state: state.clone(), heard: Arc::default() };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let routes = router(app.clone(), state);
        tokio::spawn(async move { axum::serve(listener, routes).await });
        (app, port)
    }

    async fn post(port: u16, tool: &str, args: serde_json::Value, live: bool) -> (u16, String) {
        let accept = if live { NDJSON } else { "application/json" };
        let answer = reqwest::Client::new()
            .post(format!("http://127.0.0.1:{port}/call"))
            .bearer_auth("secret")
            .header("accept", accept)
            .json(&serde_json::json!({ "tool": tool, "args": args }))
            .send()
            .await
            .unwrap();
        (answer.status().as_u16(), answer.text().await.unwrap())
    }

    #[tokio::test]
    async fn arguments_are_checked_before_the_window_hears_of_the_call() {
        let (app, port) = serve().await;
        assert_eq!(post(port, "t_echo", serde_json::json!({ "n": "5" }), false).await, (200, r#"{"result":{"n":5}}"#.into()));
        let (status, body) = post(port, "t_echo", serde_json::json!({ "m": 5 }), false).await;
        assert!(status == 400 && body.contains("did you mean") || body.contains("It takes: n"), "{status} {body}");
        assert_eq!(app.heard.lock().unwrap().iter().filter(|(event, _)| event == "mcp:call").count(), 1);
    }

    #[tokio::test]
    async fn a_live_answer_carries_the_progress_and_then_the_result() {
        let (_, port) = serve().await;
        let (status, body) = post(port, "t_slow", serde_json::json!({}), true).await;
        let lines: Vec<serde_json::Value> = body.lines().map(|l| serde_json::from_str(l).unwrap()).collect();
        assert_eq!((status, lines.len()), (200, 4), "{body}");
        assert_eq!(lines[0], serde_json::json!({ "progress": { "progress": 1.0, "total": 3.0, "message": "step 1" } }));
        assert_eq!(lines[3], serde_json::json!({ "result": { "steps": 3 }, "structured": true, "status": 200 }));
        // Failures come the same way.
        let (_, body) = post(port, "t_echo", serde_json::json!({ "n": [] }), true).await;
        assert!(body.contains(r#""status":400"#), "{body}");
    }

    #[tokio::test]
    async fn a_client_that_goes_away_stops_the_call() {
        for live in [true, false] {
            let (app, port) = serve().await;
            let asked = tokio::spawn(async move { post(port, "t_stuck", serde_json::json!({}), live).await });
            let heard = |event: &'static str| {
                let app = app.clone();
                async move {
                    for _ in 0..200 {
                        if let Some((_, payload)) = app.heard.lock().unwrap().iter().find(|(e, _)| e == event) {
                            return payload.clone();
                        }
                        tokio::time::sleep(Duration::from_millis(10)).await;
                    }
                    panic!("never heard {event}, live: {live}");
                }
            };
            let id = heard("mcp:call").await["id"].clone();
            asked.abort();
            assert_eq!(heard("mcp:cancel").await["id"], id);
            let inner = app.state.inner.lock().unwrap();
            assert!(inner.pending.is_empty());
            assert_eq!(inner.activity[0].outcome, Outcome::Cancelled);
        }
    }

    #[tokio::test]
    async fn web_pages_and_strangers_get_nothing() {
        let (app, port) = serve().await;
        let http = reqwest::Client::new();
        let tools = |url: String| http.get(url).bearer_auth("secret");
        let here = format!("http://127.0.0.1:{port}/tools");
        assert_eq!(tools(here.clone()).send().await.unwrap().status(), 200);
        assert_eq!(tools(here.clone()).header("origin", "https://example.com").send().await.unwrap().status(), 403);
        assert_eq!(tools(here.clone()).header("host", format!("rebound.example.com:{port}")).send().await.unwrap().status(), 403);
        assert_eq!(http.get(here).send().await.unwrap().status(), 401);
        assert!(app.heard.lock().unwrap().is_empty());
    }
}
