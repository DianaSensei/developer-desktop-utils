//! The MCP server as a client meets it: the real binary over stdio, in front
//! of a stand-in for the app. Both kinds of client are covered: those that
//! open a session with `initialize`, and those on 2026-07-28, which have none.
//!
//! Linux only, where the app's data folder can be moved with a variable.
#![cfg(target_os = "linux")]

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::{
    extract::State,
    http::HeaderMap,
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::sync::Notify;

const WAIT: Duration = Duration::from_secs(20);

#[derive(Clone, Default)]
struct FakeApp {
    tools: Arc<Mutex<Vec<Value>>>,
    clients: Arc<Mutex<Vec<String>>>,
    given_up: Arc<Notify>,
}

struct DataFolder(PathBuf);

impl Drop for DataFolder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

impl FakeApp {
    async fn start() -> (Self, DataFolder) {
        let app = Self::default();
        app.tools.lock().unwrap().push(json!({
            "name": "echo", "title": "Echo", "description": "Says it back", "inputSchema": { "type": "object" },
            "outputSchema": { "type": "object" }, "annotations": { "readOnlyHint": true, "idempotentHint": true, "openWorldHint": false },
        }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        // No two run at once with the same port.
        let data = DataFolder(Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("mcp-{port}")));
        let folder = data.0.join("com.desktop-devtool-app");
        std::fs::create_dir_all(&folder).unwrap();
        let found = json!({ "port": port, "token": "t" });
        std::fs::write(folder.join("mcp-bridge.json"), found.to_string()).unwrap();
        let router = Router::new().route("/tools", get(tools)).route("/call", post(call)).with_state(app.clone());
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        (app, data)
    }
}

async fn tools(State(app): State<FakeApp>) -> Json<Vec<Value>> {
    Json(app.tools.lock().unwrap().clone())
}

async fn call(State(app): State<FakeApp>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    let client = headers.get("x-devtool-client").and_then(|v| v.to_str().ok()).unwrap_or_default();
    app.clients.lock().unwrap().push(client.into());
    let lines = match body["tool"].as_str() {
        Some("echo") => vec![
            json!({ "progress": { "progress": 1.0, "total": 2.0, "message": "half" } }),
            json!({ "progress": { "progress": 2.0, "total": 2.0, "message": "all" } }),
            json!({ "result": { "said": body["args"] }, "structured": true, "status": 200 }),
        ],
        Some("hangs") => {
            struct Gone(Arc<Notify>);
            impl Drop for Gone {
                fn drop(&mut self) {
                    self.0.notify_one();
                }
            }
            let _gone = Gone(app.given_up.clone());
            return std::future::pending().await;
        }
        _ => vec![json!({ "error": "No tool of that name", "status": 404 })],
    };
    let text: String = lines.iter().map(|l| format!("{l}\n")).collect();
    ([("content-type", "application/x-ndjson")], text).into_response()
}

struct Client {
    process: Child,
    input: Option<ChildStdin>,
    output: Lines<BufReader<ChildStdout>>,
}

impl Client {
    fn start(data: &DataFolder) -> Self {
        let mut process = Command::new(env!("CARGO_BIN_EXE_devtool-mcp-server"))
            .env("XDG_DATA_HOME", &data.0)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        let input = process.stdin.take();
        let output = BufReader::new(process.stdout.take().unwrap()).lines();
        Self { process, input, output }
    }

    async fn send(&mut self, mut message: Value) {
        message["jsonrpc"] = json!("2.0");
        self.input.as_mut().unwrap().write_all(format!("{message}\n").as_bytes()).await.unwrap();
    }

    /// A request of a client on 2026-07-28, which names itself every time.
    async fn ask(&mut self, id: u32, method: &str, params: Value) {
        self.send(json!({ "id": id, "method": method, "params": modern(params) })).await;
    }

    async fn next(&mut self) -> Value {
        let line = tokio::time::timeout(WAIT, self.output.next_line()).await.expect("the server said nothing");
        serde_json::from_str(&line.unwrap().expect("the server closed")).unwrap()
    }

    /// Skips what comes in between, such as a changed tool list.
    async fn answer(&mut self, id: u32) -> Value {
        loop {
            let message = self.next().await;
            if message["id"] == id {
                return message;
            }
        }
    }
}

fn modern(mut params: Value) -> Value {
    let meta = params["_meta"].take();
    params["_meta"] = json!({
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientCapabilities": {},
        "io.modelcontextprotocol/clientInfo": { "name": "modern", "version": "2" },
    });
    if let Value::Object(more) = meta {
        params["_meta"].as_object_mut().unwrap().extend(more);
    }
    params
}

#[tokio::test]
async fn a_client_without_a_session_discovers_lists_and_calls() {
    let (app, data) = FakeApp::start().await;
    let mut client = Client::start(&data);
    client.ask(1, "server/discover", json!({})).await;
    let found = client.answer(1).await;
    assert!(found["result"]["supportedVersions"].as_array().unwrap().contains(&json!("2026-07-28")), "{found}");

    client.ask(2, "tools/list", json!({})).await;
    let listed = client.answer(2).await;
    let echo = listed["result"]["tools"].as_array().unwrap().iter().find(|t| t["name"] == "echo").unwrap().clone();
    assert_eq!(echo["title"], "Echo");
    assert_eq!(echo["outputSchema"]["type"], "object");
    assert_eq!(echo["annotations"], json!({ "readOnlyHint": true, "idempotentHint": true, "openWorldHint": false }));

    client.ask(3, "tools/call", json!({ "name": "echo", "arguments": { "a": 1 }, "_meta": { "progressToken": "p" } })).await;
    for (step, message) in [(1.0, "half"), (2.0, "all")] {
        let said = client.next().await;
        assert_eq!(said["method"], "notifications/progress", "{said}");
        assert_eq!((&said["params"]["progress"], &said["params"]["message"]), (&json!(step), &json!(message)));
    }
    let answer = client.next().await;
    assert_eq!((&answer["id"], &answer["result"]["structuredContent"]), (&json!(3), &json!({ "said": { "a": 1 } })), "{answer}");
    assert_eq!(app.clients.lock().unwrap().last().unwrap(), "modern 2");

    // A tool that does not exist is the client's mistake, not a tool's failure.
    client.ask(4, "tools/call", json!({ "name": "nope", "arguments": {} })).await;
    assert_eq!(client.answer(4).await["error"]["code"], -32602);
}

#[tokio::test]
async fn a_cancelled_call_ends_in_the_app_and_gets_no_answer() {
    let (app, data) = FakeApp::start().await;
    let mut client = Client::start(&data);
    client.ask(1, "tools/call", json!({ "name": "hangs", "arguments": {} })).await;
    while app.clients.lock().unwrap().is_empty() {
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    client.send(json!({ "method": "notifications/cancelled", "params": modern(json!({ "requestId": 1 })) })).await;
    tokio::time::timeout(WAIT, app.given_up.notified()).await.expect("the app was not told");
    client.ask(2, "tools/list", json!({})).await;
    assert_eq!(client.next().await["id"], 2, "the cancelled call was answered");
}

#[tokio::test]
async fn a_changed_tool_list_reaches_who_asked_for_it() {
    let (app, data) = FakeApp::start().await;
    let mut subscriber = Client::start(&data);
    subscriber.ask(1, "subscriptions/listen", json!({ "notifications": { "toolsListChanged": true } })).await;
    assert!(subscriber.next().await["method"].as_str().unwrap().contains("acknowledged"));

    let mut session = Client::start(&data);
    let hello = json!({ "protocolVersion": "2025-11-25", "capabilities": {}, "clientInfo": { "name": "old", "version": "1" } });
    session.send(json!({ "id": 1, "method": "initialize", "params": hello })).await;
    assert_eq!(session.answer(1).await["result"]["protocolVersion"], "2025-11-25");
    session.send(json!({ "method": "notifications/initialized" })).await;
    session.send(json!({ "id": 2, "method": "tools/call", "params": { "name": "echo", "arguments": {} } })).await;
    assert_eq!(session.answer(2).await["result"]["structuredContent"], json!({ "said": {} }));
    assert_eq!(app.clients.lock().unwrap().last().unwrap(), "old 1");

    // Long enough for both to have seen the first list.
    tokio::time::sleep(Duration::from_secs(1)).await;
    app.tools.lock().unwrap().push(json!({ "name": "new", "inputSchema": { "type": "object" } }));
    for client in [&mut subscriber, &mut session] {
        assert_eq!(client.next().await["method"], "notifications/tools/list_changed");
    }
}

#[tokio::test]
async fn it_ends_with_its_client() {
    let (_app, data) = FakeApp::start().await;
    let mut client = Client::start(&data);
    client.ask(1, "subscriptions/listen", json!({ "notifications": { "toolsListChanged": true } })).await;
    client.next().await;
    drop(client.input.take());
    let ended = tokio::time::timeout(Duration::from_secs(3), client.process.wait()).await;
    assert!(ended.expect("still running").unwrap().success());
}
