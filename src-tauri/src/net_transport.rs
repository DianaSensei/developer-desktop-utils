// Alternative HTTP transports for the API Client, selectable per request.
//
// The default transport (`tauri-plugin-http`) is a browser-shaped `fetch`: it
// owns a set of headers (Origin, User-Agent, Accept-Encoding, ...) and can
// only be steered through the fetch API. For the cases where a request that
// works from a terminal must behave identically in the tool, two engines run
// the request from Rust with the caller in full control of the header list:
//
//   native — an in-process `reqwest` client (rustls, system roots, HTTP/2).
//   curl   — the machine's own `curl` executable, spawned without a shell.
//            Same TLS stack, HTTP version negotiation, proxy handling and
//            certificate store as a command typed in the terminal.
//
// Both take the same `NetRequest` and answer with the same `NetResponse`, so
// the TypeScript side wraps either one back into a `Response` and the rest of
// the request pipeline (cookies, scripts, tests, rendering) is unchanged.
//
// This module deliberately imports nothing from Tauri: the command wrappers
// live in `net_commands.rs`, and everything here is tested against a real
// local HTTP server (and, for the curl engine, the real `curl` binary).
//
// Security notes for the curl engine:
//   * No shell is involved: every header, the method and the URL are separate
//     argv elements, so there is nothing to inject into.
//   * Arguments that curl itself would interpret are never user-controlled:
//     header names are limited to RFC 9110 token characters (a name starting
//     with `@` would make `-H` read a file), the body travels over stdin
//     (`--data-binary @-`), and `--proto` pins the scheme to http(s) so a
//     `file://` or `gopher://` URL can neither be requested nor redirected to.
//   * `-q` skips `~/.curlrc`, which could otherwise redirect output or add
//     options behind the parser's back.

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::Notify;

/// Message returned when a request was cancelled; the JS side maps it to an
/// `AbortError`.
pub const CANCELLED: &str = "cancelled";

/// Upper bound for a response body. Responses are returned whole over IPC
/// (base64), so an unbounded download would exhaust memory in both processes.
const MAX_BODY_BYTES: usize = 256 * 1024 * 1024;

/// Oldest curl whose options this module relies on (`-w %{http_version}`,
/// `--proto-redir`, `--data-binary @-`, ...). It is also what Windows 10
/// 1803 shipped, the first Windows to include curl.exe.
const MIN_CURL: (u32, u32, u32) = (7, 55, 0);

// ───────────────────────────── wire types ──────────────────────────────────

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetRequest {
    /// Caller-chosen id, used by `cancel` to abort this request.
    pub id: String,
    pub method: String,
    pub url: String,
    /// Exactly the headers to send, in order. Nothing is added to them.
    #[serde(default)]
    pub headers: Vec<(String, String)>,
    #[serde(default)]
    pub body_base64: Option<String>,
    #[serde(default = "default_true")]
    pub follow_redirects: bool,
    #[serde(default = "default_max_redirects")]
    pub max_redirects: u32,
    #[serde(default = "default_true")]
    pub verify_tls: bool,
}

fn default_true() -> bool {
    true
}
fn default_max_redirects() -> u32 {
    5
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NetResponse {
    pub status: u16,
    pub status_text: String,
    pub headers: Vec<(String, String)>,
    pub body_base64: String,
    pub url: String,
    /// "1.1", "2", ... when the engine reports it.
    pub http_version: Option<String>,
    pub ttfb_ms: u64,
    pub total_ms: u64,
}

// ───────────────────────────── cancellation ────────────────────────────────

static CANCELS: OnceLock<Mutex<HashMap<String, Arc<Notify>>>> = OnceLock::new();

fn cancels() -> &'static Mutex<HashMap<String, Arc<Notify>>> {
    CANCELS.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Removes the id from the registry when the request ends, however it ends.
struct CancelGuard(String);

impl Drop for CancelGuard {
    fn drop(&mut self) {
        if let Ok(mut map) = cancels().lock() {
            map.remove(&self.0);
        }
    }
}

fn register_cancel(id: &str) -> (Arc<Notify>, CancelGuard) {
    let notify = Arc::new(Notify::new());
    if let Ok(mut map) = cancels().lock() {
        map.insert(id.to_string(), notify.clone());
    }
    (notify, CancelGuard(id.to_string()))
}

/// Aborts the request registered under `id`. Returns whether one was found.
pub fn cancel(id: &str) -> bool {
    let found = cancels().lock().ok().and_then(|m| m.get(id).cloned());
    match found {
        // `notify_one` stores a permit, so a cancel that lands just before the
        // request starts waiting is not lost.
        Some(n) => {
            n.notify_one();
            true
        }
        None => false,
    }
}

// ───────────────────────────── shared helpers ──────────────────────────────

fn decode_body(req: &NetRequest) -> Result<Vec<u8>, String> {
    match req.body_base64.as_deref() {
        None | Some("") => Ok(Vec::new()),
        Some(b64) => BASE64.decode(b64).map_err(|e| format!("Invalid request body: {e}")),
    }
}

/// http(s) only. The curl engine additionally pins this with `--proto`.
fn check_url(raw: &str) -> Result<String, String> {
    let url = raw.trim();
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) {
        return Err("Only http:// and https:// URLs are supported".to_string());
    }
    if url.bytes().any(|b| b < 0x20 || b == 0x7f) {
        return Err("The URL contains control characters".to_string());
    }
    Ok(url.to_string())
}

fn check_method(raw: &str) -> Result<String, String> {
    let m = raw.trim().to_ascii_uppercase();
    if m.is_empty() || !m.bytes().all(is_token_byte) {
        return Err(format!("Invalid HTTP method: {raw:?}"));
    }
    Ok(m)
}

/// RFC 9110 `token` characters.
fn is_token_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&b)
}

fn valid_header_name(name: &str) -> bool {
    !name.is_empty() && name.bytes().all(is_token_byte)
}

fn valid_header_value(value: &str) -> bool {
    !value.bytes().any(|b| b == 0 || b == b'\r' || b == b'\n')
}

/// `Display` of a reqwest error stops at "error sending request"; the useful
/// part (DNS failure, refused connection, TLS alert) is in its sources.
fn describe_error(e: &(dyn std::error::Error + 'static)) -> String {
    let mut parts = vec![e.to_string()];
    let mut src = e.source();
    while let Some(s) = src {
        let text = s.to_string();
        if parts.last() != Some(&text) {
            parts.push(text);
        }
        src = s.source();
    }
    parts.join(": ")
}

// ───────────────────────────── native (reqwest) ────────────────────────────

pub async fn send_native(req: NetRequest) -> Result<NetResponse, String> {
    let (cancel, _guard) = register_cancel(&req.id);
    tokio::select! {
        r = send_native_inner(&req) => r,
        _ = cancel.notified() => Err(CANCELLED.to_string()),
    }
}

async fn send_native_inner(req: &NetRequest) -> Result<NetResponse, String> {
    use reqwest::header::{HeaderMap, HeaderName, HeaderValue};

    let method = reqwest::Method::from_bytes(check_method(&req.method)?.as_bytes())
        .map_err(|e| format!("Invalid HTTP method: {e}"))?;
    let url = check_url(&req.url)?;
    let body = decode_body(req)?;

    let mut headers = HeaderMap::new();
    for (name, value) in &req.headers {
        let name = HeaderName::from_bytes(name.trim().as_bytes())
            .map_err(|_| format!("Invalid header name: {name:?}"))?;
        let value = HeaderValue::from_bytes(value.as_bytes())
            .map_err(|_| format!("Invalid value for header {name}"))?;
        headers.append(name, value);
    }

    let redirect = if req.follow_redirects && req.max_redirects > 0 {
        reqwest::redirect::Policy::limited(req.max_redirects as usize)
    } else {
        reqwest::redirect::Policy::none()
    };
    let client = reqwest::Client::builder()
        .redirect(redirect)
        .danger_accept_invalid_certs(!req.verify_tls)
        .danger_accept_invalid_hostnames(!req.verify_tls)
        .build()
        .map_err(|e| describe_error(&e))?;

    let mut builder = client.request(method.clone(), &url).headers(headers);
    if !body.is_empty() || method == reqwest::Method::POST || method == reqwest::Method::PUT {
        builder = builder.body(body);
    }

    let start = Instant::now();
    let mut res = builder.send().await.map_err(|e| describe_error(&e))?;
    let ttfb_ms = start.elapsed().as_millis() as u64;

    let status = res.status();
    let http_version = match res.version() {
        reqwest::Version::HTTP_09 => "0.9".to_string(),
        reqwest::Version::HTTP_10 => "1.0".to_string(),
        reqwest::Version::HTTP_11 => "1.1".to_string(),
        reqwest::Version::HTTP_2 => "2".to_string(),
        reqwest::Version::HTTP_3 => "3".to_string(),
        other => format!("{other:?}"),
    };
    let final_url = res.url().to_string();
    let out_headers: Vec<(String, String)> = res
        .headers()
        .iter()
        .map(|(k, v)| (k.as_str().to_string(), String::from_utf8_lossy(v.as_bytes()).into_owned()))
        .collect();

    let mut bytes: Vec<u8> = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|e| describe_error(&e))? {
        if bytes.len() + chunk.len() > MAX_BODY_BYTES {
            return Err(format!("Response is larger than {} MB", MAX_BODY_BYTES / 1024 / 1024));
        }
        bytes.extend_from_slice(&chunk);
    }

    // Taken before the base64 encode below: the clock covers the network
    // transfer only, not preparing the answer for the UI.
    let total_ms = (start.elapsed().as_millis() as u64).max(ttfb_ms);
    Ok(NetResponse {
        status: status.as_u16(),
        status_text: status.canonical_reason().unwrap_or("").to_string(),
        headers: out_headers,
        body_base64: BASE64.encode(&bytes),
        url: final_url,
        http_version: Some(http_version),
        ttfb_ms,
        total_ms,
    })
}

// ───────────────────────────── curl: discovery ─────────────────────────────

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CurlInfo {
    pub path: String,
    /// "8.5.0"
    pub version: String,
    pub version_tuple: (u32, u32, u32),
    /// TLS backend named on the first line of `curl --version`.
    pub tls: Option<String>,
    pub protocols: Vec<String>,
    pub features: Vec<String>,
    /// Found in a well-known directory because it is missing from this
    /// process's PATH (a GUI app often inherits a shorter PATH than the
    /// terminal does).
    pub via_fallback_dir: bool,
}

impl CurlInfo {
    fn has_feature(&self, name: &str) -> bool {
        self.features.iter().any(|f| f.eq_ignore_ascii_case(name))
    }
    /// Whether `--compressed` can work (curl built with zlib, brotli or zstd).
    pub fn supports_compression(&self) -> bool {
        ["libz", "brotli", "zstd"].iter().any(|f| self.has_feature(f))
    }
    pub fn supports_http2(&self) -> bool {
        self.has_feature("HTTP2")
    }
}

const TLS_BACKENDS: &[&str] = &[
    "OpenSSL", "LibreSSL", "BoringSSL", "AWS-LC", "wolfSSL", "GnuTLS", "Schannel", "SecureTransport",
    "mbedTLS", "Rustls", "NSS", "BearSSL",
];

/// Parses the output of `curl --version`.
pub fn parse_curl_version(text: &str) -> Option<CurlInfo> {
    let first = text.lines().next()?.trim();
    let mut words = first.split_whitespace();
    if words.next()? != "curl" {
        return None;
    }
    let version = words.next()?.to_string();
    let mut nums = version.split(|c: char| !c.is_ascii_digit()).filter(|s| !s.is_empty()).map(|s| s.parse::<u32>().unwrap_or(0));
    let tuple = (nums.next()?, nums.next().unwrap_or(0), nums.next().unwrap_or(0));

    let tls = first
        .split_whitespace()
        .find_map(|w| {
            let name = w.split('/').next().unwrap_or(w);
            TLS_BACKENDS.iter().find(|b| b.eq_ignore_ascii_case(name)).map(|b| (*b).to_string())
        })
        .map(|name| {
            // keep the version when the line has one: "OpenSSL/3.0.13"
            first
                .split_whitespace()
                .find(|w| w.to_ascii_lowercase().starts_with(&format!("{}/", name.to_ascii_lowercase())))
                .map(str::to_string)
                .unwrap_or(name)
        });

    let list_after = |label: &str| -> Vec<String> {
        text.lines()
            .find_map(|l| l.strip_prefix(label))
            .map(|rest| rest.split_whitespace().map(str::to_string).collect())
            .unwrap_or_default()
    };

    Some(CurlInfo {
        path: String::new(),
        version,
        version_tuple: tuple,
        tls,
        protocols: list_after("Protocols:"),
        features: list_after("Features:"),
        via_fallback_dir: false,
    })
}

fn curl_exe_name() -> &'static str {
    if cfg!(windows) {
        "curl.exe"
    } else {
        "curl"
    }
}

fn is_executable_file(p: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(p) else { return false };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

/// Directories to try when curl is not on this process's PATH.
fn fallback_dirs() -> Vec<PathBuf> {
    if cfg!(windows) {
        let root = std::env::var_os("SystemRoot").or_else(|| std::env::var_os("windir")).unwrap_or_else(|| "C:\\Windows".into());
        vec![PathBuf::from(root).join("System32")]
    } else {
        ["/usr/bin", "/bin", "/usr/local/bin", "/opt/homebrew/bin", "/opt/local/bin"]
            .iter()
            .map(PathBuf::from)
            .collect()
    }
}

/// Locates curl: PATH first (as the terminal would), then well-known
/// directories. Returns the path and whether the fallback was needed.
pub fn find_curl() -> Option<(PathBuf, bool)> {
    find_curl_in(std::env::var_os("PATH"), fallback_dirs())
}

fn find_curl_in(path_var: Option<OsString>, fallbacks: Vec<PathBuf>) -> Option<(PathBuf, bool)> {
    let name = curl_exe_name();
    if let Some(paths) = path_var {
        for dir in std::env::split_paths(&paths) {
            let candidate = dir.join(name);
            if is_executable_file(&candidate) {
                return Some((candidate, false));
            }
        }
    }
    fallbacks.into_iter().map(|d| d.join(name)).find(|c| is_executable_file(c)).map(|c| (c, true))
}

pub fn install_hint() -> &'static str {
    if cfg!(windows) {
        "curl.exe ships with Windows 10 (1803) and later in C:\\Windows\\System32. On an older or stripped-down install, add a curl build to PATH."
    } else if cfg!(target_os = "macos") {
        "curl is preinstalled at /usr/bin/curl. If it was removed, install it with `brew install curl`."
    } else {
        "Install curl with your package manager, for example `sudo apt install curl`."
    }
}

fn version_at_least(have: (u32, u32, u32), want: (u32, u32, u32)) -> bool {
    have >= want
}

async fn run_version(path: &Path) -> Result<String, String> {
    let mut cmd = tokio::process::Command::new(path);
    cmd.arg("--version").stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let out = tokio::time::timeout(Duration::from_secs(8), cmd.output())
        .await
        .map_err(|_| "`curl --version` did not finish within 8 seconds".to_string())?
        .map_err(|e| format!("could not start {}: {e}", path.display()))?;
    if !out.status.success() {
        return Err(format!(
            "`curl --version` exited with {}: {}",
            out.status.code().map(|c| c.to_string()).unwrap_or_else(|| "a signal".into()),
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

static CURL_INFO: Mutex<Option<CurlInfo>> = Mutex::new(None);

/// Finds and probes curl, caching a good result until the binary disappears.
/// Only success is cached, so installing curl while the app runs just works.
pub async fn ensure_curl() -> Result<CurlInfo, String> {
    if let Some(info) = CURL_INFO.lock().ok().and_then(|g| g.clone()) {
        if is_executable_file(Path::new(&info.path)) {
            return Ok(info);
        }
    }
    let info = probe_curl().await?;
    if let Ok(mut g) = CURL_INFO.lock() {
        *g = Some(info.clone());
    }
    Ok(info)
}

async fn probe_curl() -> Result<CurlInfo, String> {
    let (path, via_fallback) = find_curl().ok_or_else(|| format!("curl was not found. {}", install_hint()))?;
    let text = run_version(&path).await?;
    let mut info = parse_curl_version(&text).ok_or_else(|| "Unrecognised `curl --version` output".to_string())?;
    if !version_at_least(info.version_tuple, MIN_CURL) {
        return Err(format!(
            "curl {} is too old; {}.{}.{} or newer is required ({})",
            info.version, MIN_CURL.0, MIN_CURL.1, MIN_CURL.2, path.display()
        ));
    }
    info.path = path.to_string_lossy().into_owned();
    info.via_fallback_dir = via_fallback;
    Ok(info)
}

// ───────────────────────────── curl: request ───────────────────────────────

/// Private scratch directory for one request's header dump and body.
struct TempDir(PathBuf);

impl TempDir {
    /// `tag` (the request id) makes the directory attributable when
    /// debugging a leftover; only `[A-Za-z0-9-]` survives, so it cannot
    /// steer the path.
    fn new(tag: &str) -> Result<Self, String> {
        let tag: String = tag.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').take(36).collect();
        let dir = std::env::temp_dir().join(format!("devtool-curl-{tag}-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).map_err(|e| format!("Cannot create a temp directory ({}): {e}", dir.display()))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
        }
        Ok(Self(dir))
    }
    fn headers_file(&self) -> PathBuf {
        self.0.join("headers")
    }
    fn body_file(&self) -> PathBuf {
        self.0.join("body")
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Format of the `-w` summary printed after the transfer, one value per line.
const WRITE_OUT: &str = "%{http_code}\\n%{http_version}\\n%{url_effective}\\n%{time_starttransfer}\\n%{time_total}\\n";

fn os(s: &str) -> OsString {
    OsString::from(s)
}

/// What decides curl's flags — everything about a request except the body's
/// bytes. The Console asks for the command before a request is sent, so it
/// must not need the (possibly large) body.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandSpec {
    pub method: String,
    pub url: String,
    #[serde(default)]
    pub headers: Vec<(String, String)>,
    #[serde(default)]
    pub has_body: bool,
    #[serde(default = "default_true")]
    pub follow_redirects: bool,
    #[serde(default = "default_max_redirects")]
    pub max_redirects: u32,
    #[serde(default = "default_true")]
    pub verify_tls: bool,
}

impl NetRequest {
    fn spec(&self, has_body: bool) -> CommandSpec {
        CommandSpec {
            method: self.method.clone(),
            url: self.url.clone(),
            headers: self.headers.clone(),
            has_body,
            follow_redirects: self.follow_redirects,
            max_redirects: self.max_redirects,
            verify_tls: self.verify_tls,
        }
    }
}

/// The options curl is started with, one `[flag, value?]` group each, without
/// the URL and without the output plumbing (`-D`, `-o`, `-w`) that only this
/// module cares about. Single source for both the real command line and the
/// copy of it the Console prints, so the two cannot drift apart.
pub fn curl_arg_groups(spec: &CommandSpec, info: &CurlInfo) -> Result<Vec<Vec<OsString>>, String> {
    let method = check_method(&spec.method)?;
    check_url(&spec.url)?;

    let g = |items: &[&str]| -> Vec<OsString> { items.iter().map(|s| os(s)).collect() };
    let mut groups: Vec<Vec<OsString>> = Vec::new();
    // `-q` is only honoured as the very first argument.
    groups.push(g(&["-q"]));
    groups.push(g(&["--silent"]));
    groups.push(g(&["--show-error"]));
    groups.push(g(&["--globoff"]));
    groups.push(g(&["--proto", "=http,https"]));
    groups.push(g(&["--proto-redir", "=http,https"]));
    if info.supports_compression() {
        groups.push(g(&["--compressed"]));
    }
    if !spec.verify_tls {
        groups.push(g(&["-k"]));
    }
    if spec.follow_redirects && spec.max_redirects > 0 {
        groups.push(g(&["-L"]));
        groups.push(vec![os("--max-redirs"), OsString::from(spec.max_redirects.to_string())]);
    }

    // curl picks the method itself where its default matches the intent, and
    // `-X` is avoided there because it sticks across redirects (a POST that
    // gets a 302 would be re-sent as POST instead of becoming a GET).
    let mut send_stdin = spec.has_body;
    match (method.as_str(), spec.has_body) {
        ("HEAD", _) => groups.push(g(&["--head"])),
        ("GET", false) => {}
        ("POST", _) => send_stdin = true,
        (m, _) => groups.push(vec![os("-X"), os(m)]),
    }

    for (name, value) in &spec.headers {
        let name = name.trim();
        if !valid_header_name(name) {
            return Err(format!("Invalid header name: {name:?}"));
        }
        if !valid_header_value(value) {
            return Err(format!("Invalid value for header {name}"));
        }
        // `Name:` would *remove* the header; `Name;` sends it empty.
        let line = if value.is_empty() { format!("{name};") } else { format!("{name}: {value}") };
        groups.push(vec![os("-H"), OsString::from(line)]);
    }
    if send_stdin {
        groups.push(g(&["--data-binary", "@-"]));
    }
    Ok(groups)
}

/// The command the Console prints: the real options plus the URL, as strings.
pub fn curl_command(spec: &CommandSpec, info: &CurlInfo) -> Result<Vec<Vec<String>>, String> {
    let mut groups: Vec<Vec<String>> = curl_arg_groups(spec, info)?
        .into_iter()
        .map(|g| g.into_iter().map(|a| a.to_string_lossy().into_owned()).collect())
        .collect();
    groups.push(vec!["--url".to_string(), check_url(&spec.url)?]);
    Ok(groups)
}

/// Builds curl's argument vector. Pure, so the exact command can be asserted.
pub fn build_curl_args(
    req: &NetRequest,
    info: &CurlInfo,
    headers_file: &Path,
    body_file: &Path,
    has_body: bool,
    extra: &[&str],
) -> Result<Vec<OsString>, String> {
    let url = check_url(&req.url)?;
    let mut a: Vec<OsString> = curl_arg_groups(&req.spec(has_body), info)?.into_iter().flatten().collect();
    a.extend(extra.iter().map(|s| os(s)));
    a.push(os("-D"));
    a.push(headers_file.as_os_str().to_owned());
    a.push(os("-o"));
    a.push(body_file.as_os_str().to_owned());
    a.extend([os("-w"), os(WRITE_OUT)]);
    a.push(os("--url"));
    a.push(OsString::from(url));

    // CreateProcess caps the command line at 32,767 characters.
    let total: usize = a.iter().map(|s| s.len() + 1).sum();
    if cfg!(windows) && total > 30_000 {
        return Err("The request headers are too long for the curl engine on Windows".to_string());
    }
    Ok(a)
}

/// Parses curl's `-D` dump. With redirects it holds one block per response;
/// the last block is the final answer.
pub fn parse_curl_headers(raw: &[u8]) -> Option<(u16, String, Vec<(String, String)>)> {
    let text = String::from_utf8_lossy(raw);
    let normalized = text.replace("\r\n", "\n");
    let block = normalized.split("\n\n").map(str::trim).filter(|b| b.starts_with("HTTP/")).last()?;
    let mut lines = block.lines();
    let status_line = lines.next()?;
    let mut parts = status_line.splitn(3, ' ');
    parts.next()?; // HTTP/1.1 | HTTP/2
    let status: u16 = parts.next()?.trim().parse().ok()?;
    let reason = parts.next().unwrap_or("").trim().to_string();
    let headers = lines
        .filter_map(|l| {
            let (k, v) = l.split_once(':')?;
            let k = k.trim();
            (!k.is_empty()).then(|| (k.to_string(), v.trim().to_string()))
        })
        .collect();
    Some((status, reason, headers))
}

fn curl_error_text(code: Option<i32>, stderr: &str) -> String {
    let msg = stderr.trim();
    match (code, msg.is_empty()) {
        (_, false) => msg.strip_prefix("curl: ").unwrap_or(msg).to_string(),
        (Some(c), true) => format!("curl exited with code {c}"),
        (None, true) => "curl was terminated".to_string(),
    }
}

/// The command a send through the curl engine runs, for the Console. Fails
/// when curl is unusable, which the send itself would report anyway.
pub async fn curl_command_for(spec: CommandSpec) -> Result<Vec<Vec<String>>, String> {
    let info = ensure_curl().await?;
    curl_command(&spec, &info)
}

pub async fn send_curl(req: NetRequest) -> Result<NetResponse, String> {
    let (cancel, _guard) = register_cancel(&req.id);
    let info = ensure_curl().await?;
    run_curl(&req, &info, &cancel, &[]).await
}

/// Runs one request through the curl executable. `extra` is appended before
/// the output options (the self-test uses it for `--noproxy`).
async fn run_curl(req: &NetRequest, info: &CurlInfo, cancel: &Notify, extra: &[&str]) -> Result<NetResponse, String> {
    let body = decode_body(req)?;
    let dir = TempDir::new(&req.id)?;
    let args = build_curl_args(req, info, &dir.headers_file(), &dir.body_file(), !body.is_empty(), extra)?;

    let send_stdin = args.iter().any(|a| a == "@-");
    let mut cmd = tokio::process::Command::new(&info.path);
    cmd.args(&args)
        .stdin(if send_stdin { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW

    let start = Instant::now();
    let mut child = cmd.spawn().map_err(|e| format!("Could not start curl ({}): {e}", info.path))?;

    if let Some(mut stdin) = child.stdin.take() {
        // Written from its own task: a large body must not block reading the
        // output, and curl may exit (and close the pipe) before reading it all.
        tokio::spawn(async move {
            let _ = stdin.write_all(&body).await;
            let _ = stdin.shutdown().await;
        });
    }
    let mut stdout = child.stdout.take().ok_or("curl stdout unavailable")?;
    let mut stderr = child.stderr.take().ok_or("curl stderr unavailable")?;
    let out_task = tokio::spawn(async move {
        let mut buf = Vec::new();
        let _ = stdout.read_to_end(&mut buf).await;
        buf
    });
    let err_task = tokio::spawn(async move {
        let mut buf = Vec::new();
        let _ = stderr.read_to_end(&mut buf).await;
        buf
    });

    let status = tokio::select! {
        s = child.wait() => s.map_err(|e| format!("curl failed: {e}"))?,
        _ = cancel.notified() => {
            // Kill and reap before the temp directory is removed, or Windows
            // refuses to delete files the process still holds open.
            let _ = child.kill().await;
            return Err(CANCELLED.to_string());
        }
    };
    let stdout_text = String::from_utf8_lossy(&out_task.await.unwrap_or_default()).into_owned();
    let stderr_text = String::from_utf8_lossy(&err_task.await.unwrap_or_default()).into_owned();
    if !status.success() {
        return Err(curl_error_text(status.code(), &stderr_text));
    }

    let mut summary = stdout_text.lines();
    let http_code: u16 = summary.next().and_then(|s| s.trim().parse().ok()).unwrap_or(0);
    let http_version = summary.next().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    let effective_url = summary.next().map(str::trim).unwrap_or("").to_string();
    let secs = |s: Option<&str>| s.and_then(|v| v.trim().parse::<f64>().ok()).map(|v| (v * 1000.0).round() as u64);
    let ttfb_ms = secs(summary.next()).unwrap_or(0);
    let total_ms = secs(summary.next()).unwrap_or_else(|| start.elapsed().as_millis() as u64).max(ttfb_ms);

    let raw_headers = tokio::fs::read(dir.headers_file()).await.unwrap_or_default();
    let (status_code, reason, headers) = parse_curl_headers(&raw_headers).unwrap_or((http_code, String::new(), Vec::new()));
    if status_code == 0 {
        return Err("curl returned no HTTP response".to_string());
    }

    let body_len = tokio::fs::metadata(dir.body_file()).await.map(|m| m.len() as usize).unwrap_or(0);
    if body_len > MAX_BODY_BYTES {
        return Err(format!("Response is larger than {} MB", MAX_BODY_BYTES / 1024 / 1024));
    }
    let bytes = tokio::fs::read(dir.body_file()).await.unwrap_or_default();
    let status_text = if reason.is_empty() {
        reqwest::StatusCode::from_u16(status_code).ok().and_then(|s| s.canonical_reason()).unwrap_or("").to_string()
    } else {
        reason
    };

    Ok(NetResponse {
        status: status_code,
        status_text,
        headers,
        body_base64: BASE64.encode(&bytes),
        url: if effective_url.is_empty() { req.url.clone() } else { effective_url },
        http_version,
        ttfb_ms,
        total_ms,
    })
}

// ───────────────────────────── curl: readiness check ───────────────────────

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckItem {
    /// Stable id the UI maps to a label.
    pub id: &'static str,
    /// "pass" | "warn" | "fail" | "info"
    pub status: &'static str,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CurlReport {
    /// No check failed: the curl engine can be used on this machine.
    pub ok: bool,
    pub path: Option<String>,
    pub version: Option<String>,
    pub tls: Option<String>,
    pub os: String,
    pub arch: String,
    pub checks: Vec<CheckItem>,
}

fn item(id: &'static str, status: &'static str, detail: impl Into<String>) -> CheckItem {
    CheckItem { id, status, detail: detail.into() }
}

/// Proxy URLs routinely carry `user:password@`; never echo that.
pub fn redact_proxy(value: &str) -> String {
    match (value.find("://"), value.rfind('@')) {
        (Some(scheme_end), Some(at)) if at > scheme_end + 3 && !value[scheme_end + 3..at].contains('/') => {
            format!("{}***@{}", &value[..scheme_end + 3], &value[at + 1..])
        }
        _ => value.to_string(),
    }
}

fn proxy_environment() -> Vec<String> {
    ["HTTP_PROXY", "http_proxy", "HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy", "NO_PROXY", "no_proxy"]
        .iter()
        .filter_map(|k| std::env::var(k).ok().filter(|v| !v.is_empty()).map(|v| format!("{k}={}", redact_proxy(&v))))
        .collect()
}

/// Everything the curl engine depends on, checked on this machine — including
/// an end-to-end request to a throwaway local server through the same code
/// path real requests use.
pub async fn curl_report() -> CurlReport {
    let mut checks: Vec<CheckItem> = Vec::new();
    let os_name = std::env::consts::OS.to_string();
    let arch = std::env::consts::ARCH.to_string();
    let report = |checks: Vec<CheckItem>, info: Option<&CurlInfo>| CurlReport {
        ok: !checks.iter().any(|c| c.status == "fail"),
        path: info.map(|i| i.path.clone()),
        version: info.map(|i| i.version.clone()),
        tls: info.and_then(|i| i.tls.clone()),
        os: os_name.clone(),
        arch: arch.clone(),
        checks,
    };

    // 1. Is there an executable?
    let Some((path, via_fallback)) = find_curl() else {
        checks.push(item("found", "fail", format!("Not found on PATH or in system folders. {}", install_hint())));
        return report(checks, None);
    };
    checks.push(item(
        "found",
        if via_fallback { "warn" } else { "pass" },
        if via_fallback {
            format!("{} (not on PATH, found in a system folder)", path.display())
        } else {
            path.display().to_string()
        },
    ));

    // 2. Does it start, and what is it?
    let text = match run_version(&path).await {
        Ok(t) => t,
        Err(e) => {
            checks.push(item("runs", "fail", e));
            return report(checks, None);
        }
    };
    let Some(mut info) = parse_curl_version(&text) else {
        checks.push(item("runs", "fail", "`curl --version` printed something unexpected"));
        return report(checks, None);
    };
    info.path = path.to_string_lossy().into_owned();
    info.via_fallback_dir = via_fallback;
    checks.push(item("runs", "pass", "`curl --version` ran"));

    // 3. Version.
    let (a, b, c) = info.version_tuple;
    if version_at_least(info.version_tuple, MIN_CURL) {
        checks.push(item("version", "pass", format!("{a}.{b}.{c} (needs {}.{}.{}+)", MIN_CURL.0, MIN_CURL.1, MIN_CURL.2)));
    } else {
        checks.push(item("version", "fail", format!("{a}.{b}.{c} is too old (needs {}.{}.{}+)", MIN_CURL.0, MIN_CURL.1, MIN_CURL.2)));
    }

    // 4. HTTPS.
    let https = info.protocols.iter().any(|p| p.eq_ignore_ascii_case("https"));
    let ssl = info.has_feature("SSL") || info.tls.is_some();
    if https && ssl {
        checks.push(item("https", "pass", info.tls.clone().unwrap_or_else(|| "TLS enabled".to_string())));
    } else {
        checks.push(item("https", "fail", "This curl build has no HTTPS support"));
    }

    // 5. HTTP/2.
    if info.supports_http2() {
        checks.push(item("http2", "pass", "Available"));
    } else {
        checks.push(item("http2", "warn", "Not available. Requests use HTTP/1.1"));
    }

    // 6. Response decompression.
    if info.supports_compression() {
        let names: Vec<&str> = ["libz", "brotli", "zstd"].into_iter().filter(|f| info.has_feature(f)).collect();
        checks.push(item("compression", "pass", names.join(", ")));
    } else {
        checks.push(item("compression", "warn", "Not available. Compressed responses are not requested"));
    }

    // 7. Scratch space for headers and body.
    let scratch = match TempDir::new("check") {
        Ok(d) => {
            let probe = d.0.join("probe");
            let wrote = tokio::fs::write(&probe, b"ok").await.map_err(|e| e.to_string());
            match wrote {
                Ok(()) => match tokio::fs::read(&probe).await.map_err(|e| e.to_string()) {
                    Ok(back) if back == b"ok" => Ok(d.0.display().to_string()),
                    Ok(_) => Err("read-back mismatch".to_string()),
                    Err(e) => Err(e),
                },
                Err(e) => Err(e),
            }
        }
        Err(e) => Err(e),
    };
    match scratch {
        Ok(dir) => checks.push(item("tempdir", "pass", dir)),
        Err(e) => checks.push(item("tempdir", "fail", format!("Cannot write temporary files: {e}"))),
    }

    // 8. End to end: the real pipeline against a local server.
    let early_fail = checks.iter().any(|c| c.status == "fail");
    if early_fail {
        checks.push(item("loopback", "info", "Skipped: an earlier check failed"));
    } else {
        match loopback_probe(&info).await {
            Ok(detail) => checks.push(item("loopback", "pass", detail)),
            Err(e) => checks.push(item("loopback", "fail", e)),
        }
    }

    // 9. Environment that changes where requests go.
    let proxies = proxy_environment();
    if !proxies.is_empty() {
        checks.push(item("proxy", "info", format!("curl will use {}", proxies.join(", "))));
    }

    report(checks, Some(&info))
}

/// Sends a POST through `run_curl` to a one-shot local server and verifies
/// what arrived: the body over stdin, a bracketed query (proving globbing is
/// off) and the response headers, status and body coming back.
async fn loopback_probe(info: &CurlInfo) -> Result<String, String> {
    use tokio::net::TcpListener;

    const PAYLOAD: &[u8] = b"devtool-probe-ping";
    let listener = TcpListener::bind("127.0.0.1:0").await.map_err(|e| format!("cannot open a local test port: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();

    let server = tokio::spawn(async move {
        let (mut sock, _) = tokio::time::timeout(Duration::from_secs(15), listener.accept()).await.ok()?.ok()?;
        let mut buf: Vec<u8> = Vec::new();
        let mut chunk = [0u8; 4096];
        let header_end = loop {
            let n = tokio::time::timeout(Duration::from_secs(10), sock.read(&mut chunk)).await.ok()?.ok()?;
            if n == 0 {
                return None;
            }
            buf.extend_from_slice(&chunk[..n]);
            if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                break pos + 4;
            }
        };
        let head = String::from_utf8_lossy(&buf[..header_end]).to_string();
        let content_length = head
            .lines()
            .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0)))
            .unwrap_or(0);
        while buf.len() < header_end + content_length {
            let n = tokio::time::timeout(Duration::from_secs(10), sock.read(&mut chunk)).await.ok()?.ok()?;
            if n == 0 {
                break;
            }
            buf.extend_from_slice(&chunk[..n]);
        }
        let received = buf[header_end..].to_vec();
        let reply = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nX-Devtool-Probe: 1\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            received.len()
        );
        let _ = sock.write_all(reply.as_bytes()).await;
        let _ = sock.write_all(&received).await;
        let _ = sock.shutdown().await;
        Some((head, received))
    });

    let req = NetRequest {
        id: uuid::Uuid::new_v4().to_string(),
        method: "POST".to_string(),
        url: format!("http://127.0.0.1:{port}/probe?x[]=1"),
        headers: vec![("Content-Type".into(), "text/plain".into()), ("X-Devtool-Check".into(), "1".into())],
        body_base64: Some(BASE64.encode(PAYLOAD)),
        follow_redirects: true,
        max_redirects: 5,
        verify_tls: true,
    };
    let never = Notify::new();
    // `--noproxy *`: a corporate HTTP_PROXY must not capture the loopback call.
    let res = tokio::time::timeout(Duration::from_secs(20), run_curl(&req, info, &never, &["--noproxy", "*"]))
        .await
        .map_err(|_| "The test request took longer than 20 seconds".to_string())?
        .map_err(|e| format!("The test request failed: {e}"))?;

    let seen = server.await.ok().flatten().ok_or("The test server received no request")?;
    let (head, received) = seen;
    if received != PAYLOAD {
        return Err("The request body did not arrive intact".to_string());
    }
    if !head.starts_with("POST /probe?x[]=1 ") {
        return Err(format!("The URL was altered: {}", head.lines().next().unwrap_or("")));
    }
    if !head.to_ascii_lowercase().contains("x-devtool-check: 1") {
        return Err("A custom header did not arrive".to_string());
    }
    if res.status != 200 {
        return Err(format!("Unexpected status {}", res.status));
    }
    if !res.headers.iter().any(|(k, v)| k.eq_ignore_ascii_case("x-devtool-probe") && v == "1") {
        return Err("Response headers were not captured".to_string());
    }
    let body = BASE64.decode(&res.body_base64).unwrap_or_default();
    if body != PAYLOAD {
        return Err("The response body was not captured intact".to_string());
    }
    Ok(format!("POST sent and answered in {} ms (HTTP/{})", res.total_ms, res.http_version.as_deref().unwrap_or("?")))
}

// ───────────────────────────── tests ───────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpListener;

    const LINUX_VERSION: &str = "curl 8.5.0 (x86_64-pc-linux-gnu) libcurl/8.5.0 OpenSSL/3.0.13 zlib/1.3 brotli/1.1.0 zstd/1.5.5 libidn2/2.3.7 libpsl/0.21.2 (+libidn2/2.3.7) libssh/0.10.6/openssl/zlib nghttp2/1.59.0 librtmp/2.3 OpenLDAP/2.6.10\nRelease-Date: 2023-12-06, security patched: 8.5.0-2ubuntu10.16\nProtocols: dict file ftp ftps gopher gophers http https imap imaps ldap ldaps mqtt pop3 pop3s rtmp rtsp scp sftp smb smbs smtp smtps telnet tftp\nFeatures: alt-svc AsynchDNS brotli GSS-API HSTS HTTP2 HTTPS-proxy IDN IPv6 Kerberos Largefile libz NTLM PSL SPNEGO SSL threadsafe TLS-SRP UnixSockets zstd\n";
    const WINDOWS_VERSION: &str = "curl 8.4.0 (Windows) libcurl/8.4.0 Schannel WinIDN\nRelease-Date: 2023-10-11\nProtocols: dict file ftp ftps http https imap imaps pop3 pop3s smtp smtps telnet tftp\nFeatures: AsynchDNS HSTS HTTPS-proxy IDN IPv6 Kerberos Largefile NTLM SPNEGO SSL SSPI threadsafe Unicode UnixSockets\n";

    fn req(method: &str, url: &str) -> NetRequest {
        NetRequest {
            id: uuid::Uuid::new_v4().to_string(),
            method: method.into(),
            url: url.into(),
            headers: vec![],
            body_base64: None,
            follow_redirects: true,
            max_redirects: 5,
            verify_tls: true,
        }
    }

    fn info() -> CurlInfo {
        let mut i = parse_curl_version(LINUX_VERSION).unwrap();
        i.path = "curl".into();
        i
    }

    fn args(r: &NetRequest, has_body: bool) -> Vec<String> {
        build_curl_args(r, &info(), Path::new("/t/h"), Path::new("/t/b"), has_body, &[])
            .unwrap()
            .iter()
            .map(|s| s.to_string_lossy().into_owned())
            .collect()
    }

    // ── parsing ──

    #[test]
    fn parses_linux_version_output() {
        let i = parse_curl_version(LINUX_VERSION).unwrap();
        assert_eq!(i.version, "8.5.0");
        assert_eq!(i.version_tuple, (8, 5, 0));
        assert_eq!(i.tls.as_deref(), Some("OpenSSL/3.0.13"));
        assert!(i.supports_http2() && i.supports_compression());
        assert!(i.protocols.contains(&"https".to_string()));
    }

    #[test]
    fn parses_windows_version_output() {
        let i = parse_curl_version(WINDOWS_VERSION).unwrap();
        assert_eq!(i.version_tuple, (8, 4, 0));
        assert_eq!(i.tls.as_deref(), Some("Schannel"));
        assert!(!i.supports_http2());
        assert!(!i.supports_compression());
    }

    #[test]
    fn rejects_foreign_version_output() {
        assert!(parse_curl_version("wget 1.21").is_none());
        assert!(parse_curl_version("").is_none());
    }

    #[test]
    fn version_comparison() {
        assert!(version_at_least((7, 55, 0), MIN_CURL));
        assert!(version_at_least((8, 0, 0), MIN_CURL));
        assert!(!version_at_least((7, 54, 9), MIN_CURL));
    }

    #[test]
    fn parses_last_block_of_a_redirect_chain() {
        let raw = b"HTTP/1.1 301 Moved Permanently\r\nLocation: /b\r\n\r\nHTTP/2 200 \r\ncontent-type: text/plain\r\nset-cookie: a=1\r\nset-cookie: b=2\r\n\r\n";
        let (status, reason, headers) = parse_curl_headers(raw).unwrap();
        assert_eq!(status, 200);
        assert_eq!(reason, "");
        assert_eq!(headers, vec![("content-type".into(), "text/plain".into()), ("set-cookie".into(), "a=1".into()), ("set-cookie".into(), "b=2".into())]);
    }

    #[test]
    fn parses_status_reason_and_colon_in_value() {
        let raw = b"HTTP/1.1 404 Not Found\r\nLocation: http://x:8080/a\r\n\r\n";
        let (status, reason, headers) = parse_curl_headers(raw).unwrap();
        assert_eq!((status, reason.as_str()), (404, "Not Found"));
        assert_eq!(headers, vec![("Location".into(), "http://x:8080/a".into())]);
    }

    #[test]
    fn temp_dir_tag_cannot_steer_the_path() {
        let d = TempDir::new("../../etc/x y").unwrap();
        let name = d.0.file_name().unwrap().to_string_lossy().into_owned();
        assert!(name.starts_with("devtool-curl-etcx"), "{name}");
        assert_eq!(d.0.parent().unwrap(), std::env::temp_dir());
    }

    #[test]
    fn redacts_proxy_credentials() {
        assert_eq!(redact_proxy("http://user:secret@proxy.corp:8080"), "http://***@proxy.corp:8080");
        assert_eq!(redact_proxy("http://proxy.corp:8080"), "http://proxy.corp:8080");
        assert_eq!(redact_proxy("localhost,.corp"), "localhost,.corp");
    }

    // ── argument construction ──

    #[test]
    fn q_is_first_and_scheme_is_pinned() {
        let a = args(&req("GET", "https://a.test/x"), false);
        assert_eq!(a[0], "-q");
        let proto = a.iter().position(|x| x == "--proto").unwrap();
        assert_eq!(a[proto + 1], "=http,https");
        assert!(a.contains(&"--globoff".to_string()));
        assert_eq!(a.last().unwrap(), "https://a.test/x");
    }

    #[test]
    fn method_handling_matches_curl_defaults() {
        assert!(!args(&req("GET", "https://a.test"), false).contains(&"-X".to_string()));
        assert!(args(&req("HEAD", "https://a.test"), false).contains(&"--head".to_string()));
        let post = args(&req("POST", "https://a.test"), false);
        assert!(!post.contains(&"-X".to_string()), "-X would stick across redirects");
        assert!(post.contains(&"@-".to_string()), "an empty POST still needs --data-binary");
        let put = args(&req("put", "https://a.test"), true);
        let x = put.iter().position(|a| a == "-X").unwrap();
        assert_eq!(put[x + 1], "PUT");
        assert!(put.contains(&"@-".to_string()));
        assert!(args(&req("DELETE", "https://a.test"), false).windows(2).any(|w| w == ["-X", "DELETE"]));
    }

    #[test]
    fn console_command_is_the_real_options_without_the_plumbing() {
        let mut r = req("PUT", "https://a.test/x");
        r.headers = vec![("X-A".into(), "1".into())];
        let groups = curl_command(&r.spec(true), &info()).unwrap();
        let flat: Vec<&str> = groups.iter().flatten().map(String::as_str).collect();
        assert_eq!(groups.last().unwrap(), &vec!["--url".to_string(), "https://a.test/x".to_string()]);
        assert!(groups.contains(&vec!["-X".to_string(), "PUT".to_string()]));
        assert!(groups.contains(&vec!["-H".to_string(), "X-A: 1".to_string()]));
        assert!(groups.contains(&vec!["--data-binary".to_string(), "@-".to_string()]));
        for internal in ["-D", "-o", "-w"] {
            assert!(!flat.contains(&internal), "{internal} is internal plumbing");
        }
        // and every option shown is one the real command line carries
        let real: Vec<String> = args(&r, true);
        for g in &groups[..groups.len() - 1] {
            for a in g {
                assert!(real.contains(a), "{a} missing from the real command");
            }
        }
    }

    #[test]
    fn headers_are_separate_arguments_in_order() {
        let mut r = req("GET", "https://a.test");
        r.headers = vec![("X-A".into(), "1".into()), ("Cookie".into(), "a=b; c=\"d\"".into()), ("X-Empty".into(), "".into())];
        let a = args(&r, false);
        let hs: Vec<&String> = a.iter().enumerate().filter(|(i, v)| *i > 0 && a[i - 1] == "-H" && !v.is_empty()).map(|(_, v)| v).collect();
        assert_eq!(hs, vec!["X-A: 1", "Cookie: a=b; c=\"d\"", "X-Empty;"]);
    }

    #[test]
    fn rejects_unsafe_headers_and_urls() {
        let mut r = req("GET", "https://a.test");
        for bad in ["@file", "Bad Name", "A:B", ""] {
            r.headers = vec![(bad.into(), "v".into())];
            assert!(build_curl_args(&r, &info(), Path::new("h"), Path::new("b"), false, &[]).is_err(), "{bad:?}");
        }
        r.headers = vec![("X".into(), "a\r\nInjected: 1".into())];
        assert!(build_curl_args(&r, &info(), Path::new("h"), Path::new("b"), false, &[]).is_err());
        for bad in ["file:///etc/passwd", "gopher://x", "ftp://x", "-o /tmp/x", "https://a.test/\nx"] {
            assert!(build_curl_args(&req("GET", bad), &info(), Path::new("h"), Path::new("b"), false, &[]).is_err(), "{bad:?}");
        }
        assert!(build_curl_args(&req("G ET", "https://a.test"), &info(), Path::new("h"), Path::new("b"), false, &[]).is_err());
    }

    #[test]
    fn tls_redirect_and_compression_flags() {
        let mut r = req("GET", "https://a.test");
        r.verify_tls = false;
        r.max_redirects = 3;
        let a = args(&r, false);
        assert!(a.contains(&"-k".to_string()));
        assert!(a.windows(3).any(|w| w == ["-L", "--max-redirs", "3"]));
        assert!(a.contains(&"--compressed".to_string()));
        r.follow_redirects = false;
        assert!(!args(&r, false).contains(&"-L".to_string()));
        // a curl without zlib/brotli/zstd must not be asked to decode
        let no_zlib = parse_curl_version(WINDOWS_VERSION).unwrap();
        let a = build_curl_args(&r, &no_zlib, Path::new("h"), Path::new("b"), false, &[]).unwrap();
        assert!(!a.iter().any(|x| x == "--compressed"));
    }

    // ── a real local server ──

    /// Serves `responses.len()` connections, replying with the canned raw
    /// responses in order, and returns each request's head+body as received.
    async fn serve(responses: Vec<Vec<u8>>) -> (u16, tokio::task::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let h = tokio::spawn(async move {
            let mut seen = Vec::new();
            for resp in responses {
                let (mut sock, _) = listener.accept().await.unwrap();
                let mut buf = Vec::new();
                let mut chunk = [0u8; 4096];
                loop {
                    let n = sock.read(&mut chunk).await.unwrap();
                    if n == 0 {
                        break;
                    }
                    buf.extend_from_slice(&chunk[..n]);
                    if let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                        let head = String::from_utf8_lossy(&buf[..p]).to_ascii_lowercase();
                        let cl = head.lines().find_map(|l| l.strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0))).unwrap_or(0);
                        if buf.len() >= p + 4 + cl {
                            break;
                        }
                    }
                }
                seen.push(String::from_utf8_lossy(&buf).into_owned());
                sock.write_all(&resp).await.unwrap();
                let _ = sock.shutdown().await;
            }
            seen
        });
        (port, h)
    }

    fn http(status: &str, headers: &str, body: &str) -> Vec<u8> {
        format!("HTTP/1.1 {status}\r\n{headers}Content-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).into_bytes()
    }

    fn curl_available() -> bool {
        find_curl().is_some()
    }

    /// Answers after 250 ms with the headers, then 250 ms later with the body,
    /// so each phase has a known duration.
    async fn serve_slow() -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let mut chunk = [0u8; 4096];
            let _ = sock.read(&mut chunk).await;
            tokio::time::sleep(Duration::from_millis(250)).await;
            sock.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 5\r\nConnection: close\r\n\r\n").await.unwrap();
            sock.flush().await.unwrap();
            tokio::time::sleep(Duration::from_millis(250)).await;
            sock.write_all(b"hello").await.unwrap();
            let _ = sock.shutdown().await;
        });
        port
    }

    /// Waiting and downloading are measured separately and add up.
    fn assert_phase_timings(res: &NetResponse) {
        let wait = res.ttfb_ms;
        let download = res.total_ms - res.ttfb_ms;
        assert!((240..450).contains(&wait), "wait was {wait} ms, expected ~250");
        assert!((240..450).contains(&download), "download was {download} ms, expected ~250");
        assert!(res.total_ms >= 490, "total was {} ms, expected ~500", res.total_ms);
    }

    #[tokio::test]
    async fn native_times_waiting_and_download_separately() {
        let port = serve_slow().await;
        let res = send_native(req("GET", &format!("http://127.0.0.1:{port}/"))).await.unwrap();
        assert_phase_timings(&res);
    }

    #[tokio::test]
    async fn curl_times_waiting_and_download_separately() {
        if !curl_available() {
            return;
        }
        let port = serve_slow().await;
        let cinfo = ensure_curl().await.unwrap();
        let res = run_curl(&req("GET", &format!("http://127.0.0.1:{port}/")), &cinfo, &Notify::new(), &["--noproxy", "*"]).await.unwrap();
        assert_phase_timings(&res);
    }

    /// What the native engine adds on its own, written down so the command the
    /// API Client's Console prints (and the Native description, which names
    /// these headers) stays truthful.
    #[tokio::test]
    async fn native_only_adds_transport_headers() {
        let (port, srv) = serve(vec![http("200 OK", "", "")]).await;
        let mut r = req("POST", &format!("http://127.0.0.1:{port}/"));
        r.headers = vec![("X-Mine".into(), "1".into())];
        r.body_base64 = Some(BASE64.encode(b"abc"));
        send_native(r).await.unwrap();
        let seen = srv.await.unwrap().remove(0);
        let mut sent: Vec<(String, String)> = seen
            .lines()
            .skip(1)
            .take_while(|l| !l.is_empty())
            .filter_map(|l| l.split_once(": "))
            .map(|(k, v)| (k.to_ascii_lowercase(), v.to_string()))
            .collect();
        sent.retain(|(k, _)| k != "host");
        sent.sort();
        assert_eq!(
            sent,
            vec![
                ("accept".to_string(), "*/*".to_string()),
                ("accept-encoding".to_string(), "gzip,deflate,br".to_string()),
                ("content-length".to_string(), "3".to_string()),
                ("x-mine".to_string(), "1".to_string()),
            ]
        );
    }

    #[tokio::test]
    async fn native_sends_exact_headers_and_reads_the_response() {
        let (port, srv) = serve(vec![http("201 Created", "X-Reply: yes\r\nSet-Cookie: a=1\r\nSet-Cookie: b=2\r\n", "hello")]).await;
        let mut r = req("POST", &format!("http://127.0.0.1:{port}/p?x=1"));
        r.headers = vec![("Cookie".into(), "sid=abc".into()), ("Origin".into(), "https://app.test".into()), ("X-Custom".into(), "v".into())];
        r.body_base64 = Some(BASE64.encode(b"{\"a\":1}"));
        let res = send_native(r).await.unwrap();
        assert_eq!((res.status, res.status_text.as_str()), (201, "Created"));
        assert!(res.ttfb_ms <= res.total_ms);
        assert_eq!(BASE64.decode(&res.body_base64).unwrap(), b"hello");
        assert_eq!(res.headers.iter().filter(|(k, _)| k == "set-cookie").count(), 2);
        assert!(res.url.ends_with("/p?x=1"));
        let seen = srv.await.unwrap().remove(0).to_ascii_lowercase();
        assert!(seen.contains("cookie: sid=abc"), "{seen}");
        assert!(seen.contains("origin: https://app.test"), "{seen}");
        assert!(seen.contains("x-custom: v"));
        assert!(seen.ends_with("{\"a\":1}"));
        assert!(!seen.contains("tauri://localhost"));
    }

    #[tokio::test]
    async fn native_follows_and_can_refuse_redirects() {
        let (port, _srv) = serve(vec![http("302 Found", "Location: /b\r\n", ""), http("200 OK", "", "end")]).await;
        let res = send_native(req("GET", &format!("http://127.0.0.1:{port}/a"))).await.unwrap();
        assert_eq!((res.status, res.url.ends_with("/b")), (200, true));

        let (port, _srv) = serve(vec![http("302 Found", "Location: /b\r\n", "")]).await;
        let mut r = req("GET", &format!("http://127.0.0.1:{port}/a"));
        r.follow_redirects = false;
        assert_eq!(send_native(r).await.unwrap().status, 302);
    }

    #[tokio::test]
    async fn native_reports_connection_errors_with_their_cause() {
        let free = TcpListener::bind("127.0.0.1:0").await.unwrap().local_addr().unwrap().port();
        let err = send_native(req("GET", &format!("http://127.0.0.1:{free}/"))).await.unwrap_err();
        assert!(err.to_lowercase().contains("connect") || err.to_lowercase().contains("refused"), "{err}");
    }

    #[tokio::test]
    async fn native_rejects_bad_input_before_connecting() {
        assert!(send_native(req("GET", "file:///etc/passwd")).await.is_err());
        let mut r = req("GET", "http://127.0.0.1:1/");
        r.headers = vec![("Bad Name".into(), "x".into())];
        assert!(send_native(r).await.unwrap_err().contains("Invalid header name"));
    }

    #[tokio::test]
    async fn native_can_be_cancelled() {
        // a server that accepts and never answers
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            let (_s, _) = listener.accept().await.unwrap();
            tokio::time::sleep(Duration::from_secs(30)).await;
        });
        let r = req("GET", &format!("http://127.0.0.1:{port}/"));
        let id = r.id.clone();
        let task = tokio::spawn(send_native(r));
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(cancel(&id));
        assert_eq!(task.await.unwrap().unwrap_err(), CANCELLED);
        assert!(!cancel(&id), "the id is released once the request ends");
    }

    #[tokio::test]
    async fn curl_round_trip_matches_native() {
        if !curl_available() {
            eprintln!("skipping: curl not installed");
            return;
        }
        let (port, srv) = serve(vec![http("201 Created", "X-Reply: yes\r\nSet-Cookie: a=1\r\nSet-Cookie: b=2\r\n", "hello")]).await;
        let mut r = req("POST", &format!("http://127.0.0.1:{port}/p?x[]=1"));
        r.headers = vec![
            ("Cookie".into(), "sid=abc".into()),
            ("Origin".into(), "https://app.test".into()),
            ("Referer".into(), "https://app.test/x".into()),
            ("sec-ch-ua".into(), "\"Chromium\";v=\"158\"".into()),
            ("User-Agent".into(), "Mozilla/5.0 (X11)".into()),
        ];
        r.body_base64 = Some(BASE64.encode(b"{\"a\":1}"));
        let cinfo = ensure_curl().await.unwrap();
        let res = run_curl(&r, &cinfo, &Notify::new(), &["--noproxy", "*"]).await.unwrap();
        assert_eq!(res.status, 201);
        assert!(res.ttfb_ms <= res.total_ms, "first byte {} after end {}", res.ttfb_ms, res.total_ms);
        assert_eq!(BASE64.decode(&res.body_base64).unwrap(), b"hello");
        assert_eq!(res.headers.iter().filter(|(k, _)| k.eq_ignore_ascii_case("set-cookie")).count(), 2);
        assert!(res.url.contains("/p?x[]=1") || res.url.contains("/p?x%5B%5D=1"));
        let seen = srv.await.unwrap().remove(0);
        let lower = seen.to_ascii_lowercase();
        assert!(seen.starts_with("POST /p?x[]=1 "), "{seen}");
        assert!(lower.contains("cookie: sid=abc") && lower.contains("origin: https://app.test") && lower.contains("referer: https://app.test/x"));
        assert!(seen.contains("sec-ch-ua: \"Chromium\";v=\"158\""));
        assert!(seen.contains("User-Agent: Mozilla/5.0 (X11)"));
        assert!(seen.ends_with("{\"a\":1}"));
    }

    #[tokio::test]
    async fn curl_sends_its_own_user_agent_and_no_origin() {
        if !curl_available() {
            return;
        }
        let (port, srv) = serve(vec![http("200 OK", "", "")]).await;
        let cinfo = ensure_curl().await.unwrap();
        run_curl(&req("GET", &format!("http://127.0.0.1:{port}/")), &cinfo, &Notify::new(), &["--noproxy", "*"]).await.unwrap();
        let seen = srv.await.unwrap().remove(0).to_ascii_lowercase();
        // exactly what the terminal would send: curl's own User-Agent and Accept
        assert!(seen.contains("user-agent: curl/"), "{seen}");
        assert!(!seen.contains("origin:"));
    }

    #[tokio::test]
    async fn curl_post_redirect_becomes_get_like_the_terminal() {
        if !curl_available() {
            return;
        }
        let (port, srv) = serve(vec![http("302 Found", "Location: /next\r\n", ""), http("200 OK", "", "done")]).await;
        let mut r = req("POST", &format!("http://127.0.0.1:{port}/start"));
        r.body_base64 = Some(BASE64.encode(b"a=1"));
        let cinfo = ensure_curl().await.unwrap();
        let res = run_curl(&r, &cinfo, &Notify::new(), &["--noproxy", "*"]).await.unwrap();
        assert_eq!(res.status, 200);
        assert!(res.url.ends_with("/next"));
        let seen = srv.await.unwrap();
        assert!(seen[0].starts_with("POST /start"));
        assert!(seen[1].starts_with("GET /next"), "{}", seen[1]);
    }

    #[tokio::test]
    async fn curl_does_not_follow_when_redirects_are_off() {
        if !curl_available() {
            return;
        }
        let (port, _srv) = serve(vec![http("302 Found", "Location: /next\r\n", "")]).await;
        let mut r = req("GET", &format!("http://127.0.0.1:{port}/start"));
        r.follow_redirects = false;
        let cinfo = ensure_curl().await.unwrap();
        let res = run_curl(&r, &cinfo, &Notify::new(), &["--noproxy", "*"]).await.unwrap();
        assert_eq!(res.status, 302);
        assert!(res.headers.iter().any(|(k, v)| k.eq_ignore_ascii_case("location") && v == "/next"));
    }

    #[tokio::test]
    async fn curl_reports_connection_failure_text() {
        if !curl_available() {
            return;
        }
        let free = TcpListener::bind("127.0.0.1:0").await.unwrap().local_addr().unwrap().port();
        let cinfo = ensure_curl().await.unwrap();
        let err = run_curl(&req("GET", &format!("http://127.0.0.1:{free}/")), &cinfo, &Notify::new(), &["--noproxy", "*"]).await.unwrap_err();
        assert!(err.to_lowercase().contains("connect"), "{err}");
    }

    #[tokio::test]
    async fn curl_refuses_non_http_urls_even_via_redirect() {
        if !curl_available() {
            return;
        }
        let (port, _srv) = serve(vec![http("302 Found", "Location: file:///etc/passwd\r\n", "")]).await;
        let cinfo = ensure_curl().await.unwrap();
        let err = run_curl(&req("GET", &format!("http://127.0.0.1:{port}/")), &cinfo, &Notify::new(), &["--noproxy", "*"]).await.unwrap_err();
        assert!(err.to_lowercase().contains("proto") || err.to_lowercase().contains("not supported") || err.to_lowercase().contains("disabled"), "{err}");
    }

    #[tokio::test]
    async fn curl_can_be_cancelled_and_cleans_up() {
        if !curl_available() {
            return;
        }
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            let (_s, _) = listener.accept().await.unwrap();
            tokio::time::sleep(Duration::from_secs(30)).await;
        });
        let r = req("GET", &format!("http://127.0.0.1:{port}/"));
        let id = r.id.clone();
        let task = tokio::spawn(async move {
            let (cancel_n, _g) = register_cancel(&r.id);
            let cinfo = ensure_curl().await.unwrap();
            run_curl(&r, &cinfo, &cancel_n, &["--noproxy", "*"]).await
        });
        tokio::time::sleep(Duration::from_millis(500)).await;
        assert!(cancel(&id));
        assert_eq!(task.await.unwrap().unwrap_err(), CANCELLED);
        // Only this request's directories: other tests run in parallel.
        let prefix = format!("devtool-curl-{id}-");
        let leftover: Vec<String> = std::fs::read_dir(std::env::temp_dir())
            .unwrap()
            .filter_map(|e| e.ok().map(|e| e.file_name().to_string_lossy().into_owned()))
            .filter(|n| n.starts_with(&prefix))
            .collect();
        assert!(leftover.is_empty(), "temp directory leaked: {leftover:?}");
    }

    /// Tauri runs an async command on a multi-threaded runtime, which needs
    /// the future to be `Send`. Compile-time check, no runtime behaviour.
    #[test]
    fn command_futures_are_send() {
        fn assert_send<T: Send>(_: &T) {}
        assert_send(&send_native(req("GET", "http://x/")));
        assert_send(&send_curl(req("GET", "http://x/")));
        assert_send(&curl_report());
    }

    #[tokio::test]
    async fn readiness_report_passes_on_a_healthy_machine() {
        if !curl_available() {
            return;
        }
        let report = curl_report().await;
        let failing: Vec<_> = report.checks.iter().filter(|c| c.status == "fail").collect();
        assert!(report.ok, "{failing:?}");
        for id in ["found", "runs", "version", "https", "tempdir", "loopback"] {
            assert!(report.checks.iter().any(|c| c.id == id && c.status == "pass"), "{id}: {:?}", report.checks);
        }
        assert!(report.version.is_some() && report.path.is_some());
    }

    #[test]
    fn finds_curl_on_path_before_fallbacks_and_reports_neither_when_absent() {
        let dir = std::env::temp_dir().join(format!("devtool-find-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let exe = dir.join(curl_exe_name());
        std::fs::write(&exe, b"#!/bin/sh\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let path_var = std::env::join_paths([&dir]).unwrap();
        assert_eq!(find_curl_in(Some(path_var.clone()), vec![]), Some((exe.clone(), false)));
        assert_eq!(find_curl_in(None, vec![dir.clone()]), Some((exe.clone(), true)));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o644)).unwrap();
            assert_eq!(find_curl_in(Some(path_var), vec![]), None, "a non-executable file is not curl");
        }
        assert_eq!(find_curl_in(Some("".into()), vec![]), None);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
